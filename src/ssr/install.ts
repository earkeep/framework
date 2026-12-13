/**
 * Install the server DOM as the runtime's globals. Import this before any module of the app or the framework:
 * their classes extend `HTMLElement`, and their stylesheets are `CSSStyleSheet`s, as their modules load.
 *
 * The DOM's classes and the custom element registry are shared: modules load once per server. Everything that
 * belongs to a page is not: `window`, `document`, `location`, `history`, `navigator`, the storages, `fetch` and
 * the timers answer for the render the calling code runs in, found with AsyncLocalStorage. So several requests
 * can render at once without one seeing another's page, cookies or state.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { EventTargetImpl, reporting } from "./dom/events.ts";
import { CSSStyleDeclaration, CSSStyleSheet } from "./dom/css.ts";
import {
  Attr,
  CharacterData,
  Comment,
  CustomElementRegistry,
  Document,
  DocumentFragment,
  DOMTokenList,
  Element,
  errors,
  HTMLElement,
  HTMLSlotElement,
  HTMLTemplateElement,
  Node,
  nodeDocument,
  Range,
  setCurrentDocument,
  ShadowRoot,
  SVGElement,
  Text,
} from "./dom/nodes.ts";
import { parseDocument } from "./dom/html.ts";
import { RUN } from "../server_protocol.ts";
import { notificationClass, observerClass, Window, type WindowHost } from "./window.ts";

/** What a render offers the globals: its window, and its own `fetch` and timers. */
export interface Page extends WindowHost {
  readonly window: Window;
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  /** Timers the page set, cleared when its render ends. */
  readonly timers: Set<unknown>;
}

/**
 * What a render keeps in AsyncLocalStorage: a handle to its page, emptied once the render is over. workerd now and
 * then keeps a store for good after `run()` has returned (a V8 global handle to it, about one in 10,000 runs), so
 * what it may keep is this handle, not the page with its whole document.
 */
export interface PageHandle {
  page: Page | null;
}

const store = new AsyncLocalStorage<PageHandle>();

export const pages = {
  /** The page the calling code runs in. */
  current: (): Page | undefined => store.getStore()?.page ?? undefined,
  run: <T>(handle: PageHandle, fn: () => T): T => store.run(handle, fn),
};

/** The registry every page shares: elements are defined once per server. */
export const customElements = new CustomElementRegistry();

/** The runtime's own, before they were wrapped. */
export const runtime = {
  fetch: globalThis.fetch.bind(globalThis),
  setTimeout: globalThis.setTimeout.bind(globalThis),
  setInterval: globalThis.setInterval.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
};

/** The page code outside a render sees, as modules load: blank, warning about nothing. */
let idle: Window | null = null;
function idleWindow(): Window {
  if (!idle) {
    const doc = new Document(customElements);
    parseDocument("", doc);
    doc.live = true;
    // Effects made outside any page keep this as the way in: it leaves every page, whichever run drains them.
    doc[RUN] = (fn) => pages.run({ page: null }, fn);
    idle = new Window(doc, new URL("http://localhost/"), new Headers(), customElements, { warn() {} });
  }
  return idle;
}

/** The window of the render the calling code runs in, or the idle one. */
export const currentWindow = (): Window => pages.current()?.window ?? idleWindow();

const warn = (api: string, what: string) => pages.current()?.warn(api, what);

/** Report an exception the way a browser does: an `error` event at the window, logged when nothing handles it. */
function report(error: unknown, target: EventTargetImpl | null) {
  const doc = target instanceof Node ? nodeDocument(target) : null;
  const view = (doc?.defaultView ?? (target instanceof Window ? target : currentWindow().document.defaultView))!;
  const event = new ErrorEvent("error", {
    error,
    message: error instanceof Error ? error.message : String(error),
    cancelable: true,
  });
  if (target instanceof Element) Object.defineProperty(event, "earkeepElement", { value: target });
  if (view.dispatchEvent(event)) console.error(error);
}

let installed = false;

export function install() {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as Record<string, unknown>;
  const define = (name: string, descriptor: PropertyDescriptor) => {
    try {
      Object.defineProperty(g, name, { configurable: true, ...descriptor });
    } catch {
      // A global the runtime will not let go of: it keeps its own.
    }
  };
  const value = (name: string, v: unknown) => define(name, { value: v, writable: true, enumerable: false });
  const perPage = (name: string, get: (w: Window) => unknown) => define(name, { get: () => get(currentWindow()), enumerable: true });

  // Errors before events: ErrorEvent extends the runtime's Event. Ours too where the runtime's cannot be cancelled
  // (workerd's ignores `cancelable`): a render marks the errors it reports as handled, else they are logged too.
  const RuntimeErrorEvent = g.ErrorEvent as typeof ErrorEvent | undefined;
  if (!RuntimeErrorEvent || !new RuntimeErrorEvent("error", { cancelable: true }).cancelable) {
    value(
      "ErrorEvent",
      class ErrorEvent extends Event {
        readonly message: string;
        readonly error: unknown;
        constructor(type: string, init: EventInit & { message?: string; error?: unknown } = {}) {
          super(type, init);
          this.message = init.message ?? "";
          this.error = init.error;
        }
      },
    );
  }
  for (const [name, cls] of Object.entries({
    Node,
    CharacterData,
    Text,
    Comment,
    Element,
    HTMLElement,
    HTMLTemplateElement,
    HTMLSlotElement,
    SVGElement,
    DocumentFragment,
    ShadowRoot,
    Document,
    Range,
    Attr,
    DOMTokenList,
    CSSStyleSheet,
    CSSStyleDeclaration,
    CustomElementRegistry,
    Window,
  }))
    value(name, cls);
  value("customElements", customElements);
  value("IntersectionObserver", observerClass("IntersectionObserver", warn));
  value("ResizeObserver", observerClass("ResizeObserver", warn));
  value("Notification", notificationClass(warn));

  perPage("window", (w) => w.window);
  perPage("document", (w) => w.document);
  perPage("location", (w) => w.location);
  perPage("history", (w) => w.history);
  perPage("navigator", (w) => w.navigator);
  perPage("localStorage", (w) => w.localStorage);
  perPage("sessionStorage", (w) => w.sessionStorage);
  // Bare addEventListener() and dispatchEvent() are the page's window's, as in a browser: also in Workers, whose
  // own (for service-worker style handlers) a module worker does not use.
  for (const name of [
    "matchMedia",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "getComputedStyle",
    "scrollTo",
    "scrollBy",
    "addEventListener",
    "removeEventListener",
    "dispatchEvent",
  ] as const)
    perPage(name, (w) => w.window[name]);

  value("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const page = pages.current();
    return page ? page.fetch(input, init) : runtime.fetch(input, init);
  });
  value("setTimeout", (callback: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const page = pages.current();
    if (!page) return runtime.setTimeout(callback, ms, ...args);
    const handle: unknown = runtime.setTimeout(
      (...a: unknown[]) => {
        page.timers.delete(handle);
        callback(...a);
      },
      ms,
      ...args,
    );
    page.timers.add(handle);
    return handle;
  });
  value("setInterval", (callback: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const handle = runtime.setInterval(callback, ms, ...args);
    pages.current()?.timers.add(handle);
    return handle;
  });

  setCurrentDocument(() => currentWindow().document);
  errors.report = (error, node) => report(error, node);
  reporting.report = (error, target) => report(error, target);
}

install();
