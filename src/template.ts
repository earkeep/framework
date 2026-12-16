/**
 * Templates: lit-html syntax with our own renderer. Dynamic child content sits between
 * `<!--[-->` and `<!--]-->` comment markers, which is also what a resumed host's drawing is adopted by.
 */

export interface Template {
  readonly __template: unique symbol;
}

import { END, SPREAD, START, scan, splitModifiers, type Modifier } from "./scan.ts";
import { putBack } from "./server_slots.ts";
import { attributeText, isMapped, selectChanged, visitorChanged } from "./attrs.ts";
import { SpreadState, setProperty, snapshot } from "./spread.ts";
import { plan, type Plan, type PartPlan, type Tree } from "./plan.ts";
import { itemsOf, pauseTracking, resumeTracking, runTracked, stopObserver, untracked, type Observer } from "./reactivity.ts";
import { flushNow, flushRenders, noteRendered, scheduleFlush } from "./scheduler.ts";
import { reportError } from "./errors.ts";
import { isServerRender, PendingTaskEvent } from "./server_render.ts";
import { DEV, HOT, SERVER_RENDER } from "./flags.ts";
import { partRoots } from "./server_protocol.ts";
import {
  globalHosts,
  globalListeners,
  heard,
  holds,
  isMade,
  noteRun,
  noteStop,
  stoppedAt,
  replayOf,
  type GlobalListener,
  resumeAwake,
  resumeContainer,
  resumeLeaving,
  unwrapResume,
} from "./resume/client.ts";

/** A template the Vite plugin planned at build time, in place of the static strings. */
export interface CompiledTemplate extends Plan {
  readonly __compiled: true;
  /** For each value, 1 when the compiler passed it as a thunk to evaluate in the part's own reactive scope. */
  lazy?: readonly number[];
  /** Filled on first use. */
  prepared?: Prepared;
  /** With lazy elements: a loader for each element the template holds, run on first use. */
  elements?: Record<string, () => Promise<unknown>>;
}

export class TemplateResult {
  constructor(
    readonly strings: CompiledTemplate,
    readonly values: readonly unknown[],
  ) {}
}

/** Templates the Vite plugin did not compile, planned on first use. Only `html` reaches the scanner and
 * the planner, so a build where every template is compiled leaves both out. */
const planned = new WeakMap<TemplateStringsArray, CompiledTemplate>();

export function html(strings: TemplateStringsArray, ...values: unknown[]): Template {
  let template = planned.get(strings);
  if (!template) planned.set(strings, (template = { ...planStrings(strings), __compiled: true }));
  return new TemplateResult(template, values) as unknown as Template;
}

const domTree: Omit<Tree<Node>, "serialize"> = {
  nodeType: (n) => n.nodeType,
  data: (n) => (n as CharacterData).data,
  localName: (n) => (n as Element).localName,
  children: (n) => [...n.childNodes],
  content: (n) => ((n as Element).localName === "template" ? (n as HTMLTemplateElement).content : null),
  attributes: (n) => [...(n as Element).attributes],
  removeAttribute: (n, name) => (n as Element).removeAttribute(name),
  removeChild: (parent, child) => void parent.removeChild(child),
};

/** What the Vite plugin does at build time, on the page's own parser. */
export function planStrings(strings: readonly string[]): Plan {
  const scanned = scan(strings);
  const template = document.createElement("template");
  template.innerHTML = scanned.html;
  return plan({ ...domTree, serialize: () => template.innerHTML }, template.content, scanned);
}

export function css(strings: TemplateStringsArray, ...values: unknown[]): CSSStyleSheet {
  let text = strings.reduce((out, s, i) => out + s + (i < values.length ? String(values[i]) : ""), "");
  // In the gallery, viewport units refer to the story's frame.
  if ((globalThis as { __earkeepGallery?: boolean }).__earkeepGallery) {
    text = text.replace(/(\d*\.?\d+)[dsl]?v(h|w|min|max|i|b)\b/g, (_, n: string, unit: string) => `${n}cq${unit}`);
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  return sheet;
}

// Helpers.

export class RepeatResult {
  constructor(
    readonly keys: PropertyKey[],
    readonly items: unknown[],
    readonly render: (item: any, index: number) => unknown,
  ) {}
}

export function repeat<T>(items: Iterable<T>, key: (item: T) => PropertyKey, render: (item: T, index: number) => Template): Template {
  // Keys now; each item renders later in its own reactive scope (see ChildPart.renderItem).
  const list = itemsOf(items);
  const keys = new Array<PropertyKey>(list.length);
  // Keys are read untracked: they identify items and are expected not to change.
  untracked(() => {
    for (let i = 0; i < list.length; i++) keys[i] = key(list[i]);
  });
  return new RepeatResult(keys, list, render) as unknown as Template;
}

export function choose<K extends PropertyKey>(value: K, cases: Partial<Record<K, () => Template>>, fallback?: () => Template): Template {
  const render = cases[value] ?? fallback;
  return (render ? render() : null) as unknown as Template;
}

export class UnsafeHTMLResult {
  constructor(
    readonly markup: string,
    /** SVG content (shapes inside an `<svg>`), not HTML. */
    readonly svg = false,
  ) {}
}

export function unsafeHTML(markup: string): Template {
  return new UnsafeHTMLResult(markup) as unknown as Template;
}

/** Markup that is SVG content, for a part inside an `<svg>`: parsed as SVG,
 * so its shapes are SVG elements (HTML parsing would make them unknown
 * HTML elements, drawn as nothing). The markup is trusted, as unsafeHTML's. */
export function unsafeSVG(markup: string): Template {
  return new UnsafeHTMLResult(markup, true) as unknown as Template;
}

export interface Ref<E extends Element = Element> {
  readonly value: E | null;
  /** Type only, never there: it makes a ref take the elements it was made for, and a wider element type too, as `Ref<HTMLElement>` for a div. */
  readonly "~set"?: (element: E | null) => void;
}

class RefObject<E extends Element> implements Ref<E> {
  value: E | null = null;
}

export function createRef<E extends Element = Element>(): Ref<E> {
  return new RefObject<E>();
}

// Preparing templates.

type PartSpec =
  /** `sole`: the part is the whole content of the element at `index`, with no markers. */
  { type: "child"; index: number; sole?: boolean } | { type: "attr"; index: number; name: string; statics: string[] };

interface Prepared {
  template: HTMLTemplateElement;
  specs: PartSpec[];
  /** For each spec, the index of its first value. */
  offsets: number[];
  /** What create() clones: the template with an empty text node in every child part, ready for text. */
  clone: DocumentFragment;
  /** The only child of `clone`, when it is an element. */
  single: Element | null;
  /** For each spec, child indexes from the root (`single` or `clone`) to its node. */
  paths: number[][];
  /** The template holds a `<slot>`: its host's children go into it (slots.ts). */
  slots: boolean;
}

/** Set on a host whose templates hold a `<slot>`, which its element then fills (slots.ts). */
export const SLOT_HOST = Symbol.for("earkeep.slotHost");

/** Called by code the Vite plugin generates for an `html` template. */
export function compiled(
  html: string,
  parts: PartPlan[],
  single: 0 | 1,
  lazy?: number[],
  elements?: Record<string, () => Promise<unknown>>,
): CompiledTemplate {
  return { html, parts, single, lazy, elements, __compiled: true };
}

const requested = new Set<string>();
/** Element modules still loading, by tag: a server rendering several pages at once makes each page that draws
 * one wait for it, not only the page that asked first. */
const loading = new Map<string, Promise<void>>();

/** Load the modules of the elements a template holds that are not defined yet. They render empty until their
 * module defines them, then upgrade in place. A server render waits for them. */
function loadElements(elements: Record<string, () => Promise<unknown>>) {
  for (const tag in elements) {
    if (requested.has(tag) || customElements.get(tag)) continue;
    requested.add(tag);
    const loaded = elements[tag]().then(
      () => void loading.delete(tag),
      (error) => {
        loading.delete(tag);
        reportError(error, null);
      },
    );
    loading.set(tag, loaded);
  }
  if (SERVER_RENDER && loading.size && isServerRender()) waitForElements(elements);
}

/** In a server render: hold the page until the modules of the elements a template holds have loaded. */
function waitForElements(elements: Record<string, () => Promise<unknown>>) {
  for (const tag in elements) {
    const loaded = loading.get(tag);
    if (loaded) document.dispatchEvent(new PendingTaskEvent(loaded.then(() => flushRenders())));
  }
}

const lazyOf = (result: TemplateResult) => result.strings.lazy;

/** Called by code the Vite plugin generates in place of an `html` tagged template. */
export function htmlCompiled(template: CompiledTemplate, values: unknown[]): Template {
  return new TemplateResult(template, values) as unknown as Template;
}

/** Called by code the Vite plugin generates for an event bound to a method (`@click=${this.save}`): calls
 * `handler`, read as the event arrived, on `self`, the object it was read from. A missing handler does
 * nothing; an object with `handleEvent` has it called. */
export function callHandler(handler: unknown, self: unknown, args: unknown[]): unknown {
  if (typeof handler === "function") return handler.apply(self, args);
  const listener = handler as { handleEvent?: (...a: unknown[]) => unknown } | null | undefined;
  return typeof listener?.handleEvent === "function" ? listener.handleEvent(...args) : undefined;
}

/** Compiled templates by content: after a hot update, unchanged templates keep their DOM. */
const byContent = new Map<string, Prepared>();

function prepare(key: CompiledTemplate): Prepared {
  if (key.prepared) {
    if (SERVER_RENDER && loading.size && key.elements && isServerRender()) waitForElements(key.elements);
    return key.prepared;
  }
  if (key.elements) loadElements(key.elements);
  if (!HOT) return (key.prepared = prepareNew(key));
  const content = `${key.html}\0${JSON.stringify(key.parts)}`;
  let p = byContent.get(content);
  if (!p) byContent.set(content, (p = prepareNew(key)));
  key.prepared = p;
  return p;
}

function prepareNew(key: CompiledTemplate): Prepared {
  const template = document.createElement("template");
  template.innerHTML = key.html;
  // Owned by the page's document, so instances are plain clones, with no adoption from the template's document.
  const clone = document.importNode(template.content, true);
  const single = key.single ? (clone.firstChild as Element) : null;
  const root: Node = single ?? clone;
  const specs: PartSpec[] = [];
  const offsets: number[] = [];
  const paths: number[][] = [];
  for (const [index, offset, path, a, statics] of key.parts) {
    specs.push(
      statics ? { type: "attr", index, name: a as string, statics } : a ? { type: "child", index, sole: true } : { type: "child", index },
    );
    offsets.push(offset);
    paths.push(path);
    if (a || statics) {
      if (DEV && nodeAt(root, path)?.nodeType !== 1) throw new Error(`Template part ${index} is not on an element: ${key.html}`);
      continue;
    }
    // A child part gets an empty text node after its start marker, ready for text. Parts come in document
    // order, so the text nodes before this one are in place, as the path counts them.
    const marker = nodeAt(root, path);
    if (DEV && (marker?.nodeType !== 8 || (marker as Comment).data !== START))
      throw new Error(`Template part ${index} is not on a marker: ${key.html}`);
    marker!.parentNode!.insertBefore(document.createTextNode(""), marker!.nextSibling);
  }
  return { template, specs, offsets, clone, single, paths, slots: !!template.content.querySelector("slot") };
}

function nodeAt(root: Node, path: readonly number[]): Node | null {
  let node: Node | null = root;
  for (const i of path) node = node?.childNodes[i] ?? null;
  return node;
}

// Parts.

interface Part {
  set(value: unknown): void;
  dispose(): void;
}

export interface RenderOptions {
  /** `this` for event handlers. */
  host: unknown;
  /** Dispatch bubbling events from one listener on this node (the document or a shadow root) instead of one per element. */
  delegate?: Node;
  /** Event types already delegated for these options. */
  delegated?: Set<string>;
}

// Event delegation: one listener per event type on a root, which calls the handlers on the event's path.
const DELEGATED = new Set([
  "click",
  "dblclick",
  "auxclick",
  "contextmenu",
  "input",
  "change",
  "submit",
  "keydown",
  "keyup",
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "focusin",
  "focusout",
]);
/** What a delegated event calls on the elements of its path: a part of a template, or a listener of a spread. */
export interface Handler {
  handle(event: Event): void;
}
const HANDLERS = Symbol("earkeep.handlers");
/** On an element: its handlers for each delegated type, in the order they were added. */
type Handlers = { [HANDLERS]?: Record<string, Handler[]> };
const delegatedRoots = new WeakMap<Node, Set<string>>();
/** The `@document:` parts of a delegated type, by document: called by the document's delegated listener after the walk. */
const GLOBALS = new WeakMap<Node, Map<string, Set<AttrPart>>>();

function delegate(root: Node, type: string) {
  let types = delegatedRoots.get(root);
  if (!types) delegatedRoots.set(root, (types = new Set()));
  if (types.has(type)) return;
  types.add(type);
  root.addEventListener(type, dispatchDelegated);
  // An event dispatched without bubbling (new Event("input")) reaches the root only while capturing.
  root.addEventListener(type, dispatchToTarget, true);
}

/**
 * Adds `handler` to the handlers the delegated listener of `options.delegate` calls for `type` on `el`. Returns the
 * function that takes it off, or null when the type is not delegated here (it needs a listener of its own).
 */
export function route(options: RenderOptions, el: Element, type: string, handler: Handler): (() => void) | null {
  if (!options.delegate || !DELEGATED.has(type)) return null;
  const list = (((el as Element & Handlers)[HANDLERS] ??= {})[type] ??= []);
  list.push(handler);
  // Registered once per root and type; the options remember it for the parts that share them.
  const done = (options.delegated ??= new Set());
  if (!done.has(type)) {
    done.add(type);
    delegate(options.delegate, type);
  }
  return () => void list.splice(list.indexOf(handler), 1);
}

function dispatchToTarget(this: Node, event: Event) {
  if (event.bubbles) return;
  const target = event.composedPath()[0] as Node & Handlers;
  const handlers = target?.[HANDLERS]?.[event.type];
  if (!handlers?.length || target.getRootNode() !== this) return;
  let immediate = false;
  const unwatch = watchStops(event, (now) => {
    if (now) immediate = true;
  });
  try {
    Object.defineProperty(event, "currentTarget", { configurable: true, value: target });
    callHandlers(handlers, event, () => immediate);
  } finally {
    unwatch();
    delete (event as { currentTarget?: unknown }).currentTarget;
    flushNow();
  }
}

/**
 * Calls the handlers of one element for an event, as listeners of that element would be called: each in its own turn, one
 * that throws is reported and the others still run, and one that stops the event at once (`halted`) is the last.
 */
function callHandlers(handlers: readonly Handler[], event: Event, halted: () => boolean) {
  for (const handler of [...handlers]) {
    if (halted()) break;
    try {
      handler.handle(event);
    } catch (error) {
      reportError(error, null);
    }
  }
}

/**
 * Calls `onStop` when something stops the event (`stopPropagation()`, `stopImmediatePropagation()`, `cancelBubble = true`), with
 * whether it was the immediate kind, until the returned function puts the event back. What was there is called through and put back as it was, own property or
 * not: a DOM that keeps its own record of stops on the event (the server's) sees them as before.
 */
function watchStops(event: Event, onStop: (immediate: boolean) => void): () => void {
  const undo: (() => void)[] = [];
  const own = (name: string) => Object.getOwnPropertyDescriptor(event, name);
  const put = (name: string, descriptor: PropertyDescriptor) => {
    const before = own(name);
    Object.defineProperty(event, name, { configurable: true, ...descriptor });
    undo.push(() =>
      before ? void Object.defineProperty(event, name, before) : void delete (event as unknown as Record<string, unknown>)[name],
    );
  };
  for (const name of ["stopPropagation", "stopImmediatePropagation"] as const) {
    const inner = event[name];
    put(name, {
      value: () => {
        onStop(name === "stopImmediatePropagation");
        inner.call(event);
      },
    });
  }
  // `cancelBubble` is an accessor of the prototype, or of the event itself in a DOM that keeps its own record.
  const bubble = own("cancelBubble") ?? Object.getOwnPropertyDescriptor(Event.prototype, "cancelBubble")!;
  put("cancelBubble", {
    get: () => bubble.get!.call(event),
    set: (value: boolean) => {
      if (value) onStop(false);
      bubble.set!.call(event, value);
    },
  });
  return () => undo.forEach((restore) => restore());
}

function dispatchDelegated(this: Node, event: Event) {
  const path = event.composedPath();
  const end = path.indexOf(this);
  // Only nodes in this root's tree: handlers inside a nested shadow root are its own root's to call.
  let start = 0;
  for (let i = end - 1; i >= 0; i--) {
    if (path[i] instanceof ShadowRoot) {
      start = i + 1;
      break;
    }
  }
  // The document's own listeners of this type, called after the walk and not when it was stopped: they run here, not
  // in a listener of their own, so that a stop inside the walk reaches them whichever was bound first. The walk's
  // changes are drawn first, as before a listener of the document, so a part the walk's handler removed (a closed
  // menu's click-outside) does not run and the others see current values; a part drawn by this event is not called for it.
  const globals = GLOBALS.get(this)?.get(event.type);
  const parts = globals ? [...globals] : [];
  // Whether a handler of the walk stopped the event. A stop that was there before the walk is a native listener's of the
  // document (or an ancestor's, added outside the framework): it is no business of the handlers, which the elements' own
  // listeners would have heard anyway, nor of the document's parts, which hear what the template did not stop. The stop
  // methods are watched for the length of the walk to tell the two apart.
  let stopped = false;
  let immediate = false;
  const unwatch = watchStops(event, (now) => {
    stopped = true;
    if (now) immediate = true;
  });
  try {
    try {
      for (let i = start; i < end; i++) {
        const node = path[i] as Node & Handlers;
        const handlers = node[HANDLERS]?.[event.type];
        if (!handlers?.length) continue;
        Object.defineProperty(event, "currentTarget", { configurable: true, value: node });
        // Several on one element are as several listeners are: a stop keeps the event from the next element, not from these
        // (an immediate one does), and one that throws is reported while the others still run.
        callHandlers(handlers, event, () => immediate);
        if (stopped) break;
      }
    } finally {
      delete (event as { currentTarget?: unknown }).currentTarget;
      unwatch();
    }
    if (parts.length) flushNow();
    if (!stopped) {
      Object.defineProperty(event, "currentTarget", { configurable: true, value: this });
      // As listeners of their own would be: one that throws is reported and the others still hear the event.
      for (const part of parts) {
        if (!globals!.has(part)) continue;
        try {
          part.handle(event);
        } catch (error) {
          reportError(error, null);
        }
      }
    }
  } finally {
    delete (event as { currentTarget?: unknown }).currentTarget;
    flushNow();
  }
}

const LIVE = new Set(["value", "checked", "selected", "valueAsNumber"]);

const UNSET = Symbol("unset");

class AttrPart implements Observer {
  private last: unknown = UNSET;
  // Bound to thunks: the part evaluates them in its own reactive scope and updates itself when they change.
  private src: readonly unknown[] | null = null;
  private srcOffset = 0;
  private srcLazy: readonly number[] | null = null;
  private dirty = false;
  deps: Map<Set<Observer>, number> | null = null;
  dep: Set<Observer> | null = null;
  depEpoch = 0;
  epoch = 0;
  get eager() {
    return false;
  }
  private listener: ((e: Event) => void) | null = null;
  private handler: unknown;
  /** Where a `@document:`/`@window:` listener is, to take it off. */
  private globalTarget: EventTarget | null = null;
  private kind: "attr" | "prop" | "bool" | "event" | "global" | "ref" | "spread" | "choices";
  /** What watches a select's options, made with its first choice. */
  private watching: MutationObserver | null = null;
  /** A spread's hold on its element, made on its first value. */
  private spreading: SpreadState | null = null;
  private key: string;
  /** The modifiers of a listener (`@click.prevent.stop`): what it does before the handler. */
  private mods: readonly Modifier[] = [];
  /** The options of a listener that asks for capture, passive or prevent. */
  private listenerOptions: AddEventListenerOptions | undefined;
  /** A listener that asks for capture or passive is its own, never delegated nor called by the document's dispatcher. */
  private ownListener = false;
  /** A `@document:` part of a delegated type, called by the document's dispatcher, not a listener of its own. */
  private routed = false;
  /** Takes the part out of its host's list of global listeners (what a wake of a resumed page calls directly). */
  private announced: (() => void) | null = null;
  /** Number of values: one, or one per gap in an interpolated attribute. */
  readonly count: number;
  readonly el: Element;
  /** Set for a server's element until its first value: what the visitor did to the field is kept. */
  private adopted: boolean;
  private statics: string[];
  private options: RenderOptions;

  constructor(
    el: Element,
    name: string,
    statics: string[],
    options: RenderOptions,
    /** When a server's element is adopted: the same element in the template, as a spread's "before". */
    private pristine?: Element,
    /** The names the bindings before it in the same tag set. */
    private earlier: ReadonlySet<string> = new Set(),
  ) {
    this.el = el;
    this.adopted = pristine !== undefined;
    this.statics = statics;
    this.options = options;
    this.count = statics.length - 1;
    const prefix = name[0];
    if (name.startsWith(SPREAD)) ((this.kind = "spread"), (this.key = name));
    else if (prefix === ".") {
      this.key = name.slice(1);
      // `bind` on a `<select multiple>` reads into the options, which are the only property that holds several choices.
      this.kind = this.key === "selectedValues" ? "choices" : "prop";
    } else if (prefix === "?") ((this.kind = "bool"), (this.key = name.slice(1)));
    else if (prefix === "@") {
      const split = splitModifiers(name);
      this.kind = /^@(document|window):/.test(split.name) ? "global" : "event";
      this.key = split.name.slice(1);
      this.mods = split.mods;
      this.ownListener = this.mods.includes("capture") || this.mods.includes("passive");
      // `.prevent` asks for a listener that may prevent: wheel and touch listeners on the window and document are
      // passive by default, and would ignore it.
      if (this.ownListener || this.mods.includes("prevent")) {
        this.listenerOptions = {
          capture: this.mods.includes("capture"),
          passive: this.mods.includes("passive") ? true : this.mods.includes("prevent") ? false : undefined,
        };
      }
    } else if (name === "ref") ((this.kind = "ref"), (this.key = name));
    else ((this.kind = "attr"), (this.key = name));
  }

  /** The attribute or property a binding sets, which a spread after it in the tag may find already set. */
  get attributeName(): string | null {
    return this.kind === "attr" || this.kind === "bool" || this.kind === "prop" ? this.key : null;
  }

  /** Set from values[offset], or values[offset..offset+count) for an interpolated attribute. */
  set(values: readonly unknown[], offset: number) {
    if (this.count === 1 || this.kind !== "attr") return this.setOne(values[offset]);
    let next = this.statics[0];
    for (let i = 0; i < this.count; i++) next += attributeText(this.key, values[offset + i]) + this.statics[i + 1];
    this.setAttr(next);
  }

  private setAttr(next: string | null) {
    if (next === this.last) return;
    this.last = next;
    if (next === null) this.el.removeAttribute(this.key);
    else this.el.setAttribute(this.key, next);
  }

  setOne(value: unknown) {
    switch (this.kind) {
      case "attr": {
        const [before, after] = this.statics;
        if (before === "" && after === "") {
          if (value === null || value === undefined) this.setAttr(null);
          else if (isMapped(value) && /^(class|style)$/i.test(this.key)) this.setAttr(attributeText(this.key, value) || null);
          else this.setAttr(String(value));
        } else this.setAttr(before + attributeText(this.key, value) + after);
        return;
      }
      case "prop": {
        const target = this.el as unknown as Record<string, unknown>;
        if (LIVE.has(this.key)) {
          // An infinite number is no number a field can hold: it is empty.
          if (this.key === "valueAsNumber" && !Number.isFinite(value)) value = NaN;
          // What the visitor did to a server's field before the host woke is kept: their event is replayed, and tells the model.
          const kept = this.adopted && visitorChanged(this.el, this.key);
          this.adopted = false;
          // Object.is: an empty number field holds NaN, which is the value of a model without a number.
          if (!kept && !Object.is(target[this.key], value)) setProperty(this.el, this.key, value);
          // A select takes the option its value names, and has none yet when it is drawn before its options (a list
          // that fills later): the choice is made again whenever its options change.
          if (this.key === "value" && this.el.localName === "select") this.follow(() => setProperty(this.el, "value", this.last));
        } else if (!Object.is(this.last, value)) {
          setProperty(this.el, this.key, value);
        }
        this.last = value;
        return;
      }
      case "choices": {
        const chosen = value as string[];
        // The server's select keeps the choice and marks its options when the page is written.
        if (!(this.el as HTMLSelectElement).options) return setProperty(this.el, "selectedValues", chosen);
        const apply = () => {
          for (const option of (this.el as HTMLSelectElement).options) option.selected = (this.last as string[]).includes(option.value);
        };
        this.last = chosen;
        if (!(this.adopted && selectChanged(this.el as HTMLSelectElement))) apply();
        this.adopted = false;
        this.follow(apply);
        return;
      }
      case "spread":
        // The names the key lists, after "...", are bindings later in the tag, which win.
        if (!this.spreading) {
          this.spreading = new SpreadState(this.el, new Set(this.key.slice(SPREAD.length).split(" ")), this.options.host, (type, handler) =>
            route(this.options, this.el, type, handler),
          );
          if (this.pristine) this.spreading.adopt(this.pristine, this.earlier);
        }
        this.spreading.set(value);
        return;
      case "bool": {
        const on = !!value;
        if (on === this.last) return;
        this.last = on;
        this.el.toggleAttribute(this.key, on);
        return;
      }
      case "event":
        this.handler = value;
        if (this.options.delegate && DELEGATED.has(this.key) && !this.ownListener) {
          if (!this.listener && value) {
            this.listener = dispatchDelegated;
            route(this.options, this.el, this.key, this);
          }
          return;
        }
        if (!this.listener && value) {
          this.listener = (e: Event) => {
            try {
              this.handle(e);
            } finally {
              flushNow();
            }
          };
          this.el.addEventListener(this.key, this.listener, this.listenerOptions);
        }
        return;
      case "global":
        // `@document:keydown`, `@window:resize`: on the element's document or
        // window for as long as the part is drawn (dispose takes it off).
        this.handler = value;
        if (!this.listener && value) {
          const [on, type] = this.key.split(":");
          const doc = this.el.ownerDocument;
          const target = on === "window" ? doc.defaultView : doc;
          if (on === "document" && DELEGATED.has(type) && !this.ownListener) {
            // Called by the document's delegated listener after the walk of the elements, so that a `.stop` in the walk
            // keeps it from running, whichever was bound first.
            this.routed = true;
            this.announce(on, type);
            this.listener = dispatchDelegated;
            const byType = GLOBALS.get(doc) ?? new Map<string, Set<AttrPart>>();
            GLOBALS.set(doc, byType);
            const parts = byType.get(type) ?? new Set<AttrPart>();
            byType.set(type, parts.add(this));
            delegate(doc, type);
            this.globalTarget = doc;
            return;
          }
          this.listener = (e: Event) => {
            try {
              this.handle(e);
            } finally {
              flushNow();
            }
          };
          target?.addEventListener(type, this.listener, this.listenerOptions);
          this.globalTarget = target;
          this.announce(on, type);
        }
        return;
      case "ref": {
        const previous = this.last === UNSET ? undefined : this.last;
        if (previous !== value) {
          setRef(previous, null);
          // Inside a part being set, the element may still be in a fragment
          // not yet inserted: its callback runs once the outermost set is done.
          if (refDepth > 0) pendingRefs.push(value, this.el);
          else setRef(value, this.el);
        }
        this.last = value;
        return;
      }
    }
  }

  /** Lists the listener of the document or the window with its host, for a wake that calls it for an event it slept through. */
  private announce(on: string, type: string) {
    const host = this.options.host;
    if (typeof host !== "object" || !host) return;
    const listener: GlobalListener = {
      where: on === "window" ? "window" : "document",
      type,
      capture: !!this.listenerOptions?.capture,
      part: this,
      call: (e) => {
        try {
          this.handle(e, true);
        } finally {
          flushNow();
        }
      },
    };
    const list = globalListeners.get(host) ?? new Set();
    globalListeners.set(host, list.add(listener));
    globalHosts.add(host);
    this.announced = () => {
      list.delete(listener);
      if (!list.size) globalHosts.delete(host);
    };
  }

  /** Call the event handler: a function (with the host as `this`) or an object with handleEvent(). `called` is a wake calling a global listener it
   * woke the host for, directly. */
  handle(e: Event, called = false) {
    const h = this.handler as ((e: Event) => void) | { handleEvent(e: Event): void } | null;
    // A replay for the element handlers of the hosts a wake woke: the listeners of the document or the window are called directly, and an element's that
    // the original reached ran for it (the record `noteRun` keeps), not any other, whatever kept the original from them.
    const original = replayOf(e);
    if (original && (this.kind === "global" || heard(this, original))) {
      // Its handler heard the original, but the stop of its modifier is the dispatch again's too, which is not to reach what the original did not.
      if (this.kind !== "global" && this.mods.includes("stop") && !(this.mods.includes("self") && e.target !== e.currentTarget))
        e.stopPropagation();
      // A stop the handler made itself (or an earlier one's) ended the original there: it ends the dispatch again too.
      if (this.kind !== "global" && stoppedAt(this, original)) e.stopPropagation();
      return;
    }
    // A handler that went null leaves the listener inert: the modifiers do nothing either (a replay's stop for what the original reached is above).
    if (!h) return;
    // A global listener the event reaches while a wake has yet to call the listeners of an event heard before it waits for that wake's turn.
    // Its `.prevent` is not late, as it is not for a sleeping one: the event is still being dispatched.
    if (this.kind === "global" && !called && !original && holds(this.options.host as object, e)) {
      if (this.mods.includes("prevent") && !(this.mods.includes("self") && e.target !== e.currentTarget)) e.preventDefault();
      return;
    }
    noteRun(this, original ?? e);
    if (this.mods.includes("self") && e.target !== e.currentTarget) return;
    if (this.mods.includes("prevent")) e.preventDefault();
    if (this.mods.includes("stop")) e.stopPropagation();
    try {
      if (typeof h === "function") h.call(this.options.host, e);
      else h.handleEvent(e);
    } finally {
      noteStop(this, original ?? e);
    }
  }

  /** Take values[offset..offset+count), some of them thunks, and keep them up to date. */
  bind(values: readonly unknown[], offset: number, lazy: readonly number[]) {
    this.src = values;
    this.srcOffset = offset;
    this.srcLazy = lazy;
    this.refresh();
  }

  unbind() {
    if (!this.src) return;
    this.src = null;
    stopObserver(this);
  }

  notify() {
    if (this.dirty || !this.src) return;
    this.dirty = true;
    scheduleFlush(this, this.el);
  }

  flush() {
    if (!this.dirty || !this.src) return;
    this.refresh();
    noteRendered(this.options.host);
  }

  private refresh() {
    this.dirty = false;
    const previous = pauseTracking();
    try {
      if (this.count === 1) {
        // One value: no array to build.
        this.setOne(runTracked(this, resolveOne, this));
      } else {
        this.set(runTracked(this, resolveAttr, this), 0);
      }
    } finally {
      resumeTracking(previous);
    }
  }

  /** Bound only when its one value is a thunk (anyLazy), so it is one. */
  resolveOne(): unknown {
    const value = (this.src![this.srcOffset] as () => unknown)();
    // A spread's record is read here, in the part's reactive scope.
    return this.kind === "spread" ? snapshot(value) : value;
  }

  resolve(): unknown[] {
    const out = new Array(this.count);
    const { src, srcOffset, srcLazy } = this;
    for (let i = 0; i < this.count; i++) {
      const v = src![srcOffset + i];
      out[i] = srcLazy![srcOffset + i] ? (v as () => unknown)() : v;
    }
    return out;
  }

  /** Calls `again` whenever the options of the select change, so a choice made before they were there is made again. */
  private follow(again: () => void) {
    if (this.watching || typeof MutationObserver === "undefined") return;
    this.watching = new MutationObserver(again);
    this.watching.observe(this.el, { childList: true, subtree: true });
  }

  dispose() {
    this.unbind();
    this.watching?.disconnect();
    if (this.kind === "ref" && this.last !== UNSET) setRef(this.last, null);
    // The listener stays: a disposed part's DOM is being removed, and the handler is dropped.
    // One on the document or the window outlives that DOM, so it goes.
    this.announced?.();
    this.announced = null;
    if (this.routed) {
      GLOBALS.get(this.globalTarget as Node)!
        .get(this.key.split(":")[1])!
        .delete(this);
      this.routed = false;
    } else if (this.globalTarget && this.listener)
      this.globalTarget.removeEventListener(this.key.split(":")[1], this.listener, this.listenerOptions);
    this.globalTarget = null;
    this.handler = null;
    this.spreading?.dispose();
  }
}

function resolveAttr(part: AttrPart): unknown[] {
  return part.resolve();
}

function resolveOne(part: AttrPart): unknown {
  return part.resolveOne();
}

function setRef(ref: unknown, el: Element | null) {
  if (typeof ref === "function") ref(el);
  else if (ref && typeof ref === "object" && "value" in ref) (ref as { value: Element | null }).value = el;
}

/** Scratch space for TemplateInstance.create(); instances are created one at a time. */
const walkStack: Node[] = [];
const EMPTY_PATH: number[] = [];

class TemplateInstance {
  parts: (ChildPart | AttrPart)[] = [];

  constructor(
    readonly prepared: Prepared,
    private options: RenderOptions,
  ) {}

  /** Clone the template; returns the node to insert (the root element, or a fragment). */
  create(): Node {
    const { specs, paths, single, clone, slots } = this.prepared;
    if (slots && this.options.host) (this.options.host as { [SLOT_HOST]?: boolean })[SLOT_HOST] = true;
    const root = (single ?? clone).cloneNode(true);
    // Walk to each part's node, continuing from the previous part's path.
    const stack = walkStack;
    stack[0] = root;
    let previous: number[] = EMPTY_PATH;
    const parts: (ChildPart | AttrPart)[] = (this.parts = new Array(specs.length));
    for (let i = 0; i < specs.length; i++) {
      const path = paths[i];
      let d = 0;
      while (d < path.length && d < previous.length && path[d] === previous[d]) d++;
      let node: Node = stack[d];
      for (; d < path.length; d++) {
        node = node.firstChild!;
        for (let k = path[d]; k > 0; k--) node = node.nextSibling!;
        stack[d + 1] = node;
      }
      previous = path;
      const spec = specs[i];
      if (spec.type === "child") {
        let part: ChildPart;
        if (spec.sole) {
          part = new ChildPart(null, null, this.options, node);
        } else {
          // A custom element given a part's content: what is in it is the caller's, never a server's drawing.
          const parent = node.parentNode as Element | null;
          if (parent?.localName?.includes("-")) givenParts.add(parent);
          const text = node.nextSibling as Text;
          part = new ChildPart(node as Comment, text.nextSibling as Comment, this.options);
          part.content = TEXT;
          part.textNode = text;
        }
        parts[i] = part;
      } else parts[i] = new AttrPart(node as Element, spec.name, spec.statics, this.options);
    }
    return root;
  }

  /** Create parts for `list`, the live DOM nodes the template was rendered to, in walk order. */
  bind(list: Node[], statics: Node[]) {
    for (const spec of this.prepared.specs) {
      const node = list[spec.index];
      if (spec.type === "child") {
        if (spec.sole) this.parts.push(new ChildPart(null, null, this.options, node));
        // The walker visits a part's end marker right after its start marker.
        else this.parts.push(new ChildPart(node as Comment, list[spec.index + 1] as Comment, this.options));
      } else {
        // The element as the template wrote it is what a spread puts back when a key leaves: what the server wrote is no "before".
        const earlier = new Set<string>();
        for (const part of this.parts)
          if (part instanceof AttrPart && part.el === node && part.attributeName) earlier.add(part.attributeName);
        this.parts.push(new AttrPart(node as Element, spec.name, spec.statics, this.options, statics[spec.index] as Element, earlier));
      }
    }
  }

  update(values: readonly unknown[], lazy?: readonly number[]) {
    const offsets = this.prepared.offsets;
    const parts = this.parts;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const o = offsets[i];
      if (part instanceof AttrPart) {
        if (lazy && anyLazy(lazy, o, part.count)) part.bind(values, o, lazy);
        else {
          part.unbind();
          part.set(values, o);
        }
      } else if (lazy && lazy[o]) {
        part.bindThunk(values[o] as () => unknown);
      } else {
        part.unbindThunk();
        part.set(values[o], false);
      }
    }
  }

  dispose() {
    for (const part of this.parts) part.dispose();
  }
}

type Content =
  | { kind: "empty" }
  /** The text node is the part's textNode: one shared record, no allocation per part. */
  | { kind: "text" }
  | { kind: "template"; instance: TemplateInstance }
  | { kind: "list"; parts: ChildPart[] }
  | { kind: "keyed"; keys: PropertyKey[]; parts: ChildPart[] }
  | { kind: "html"; markup: string }
  | { kind: "node"; node: Node };

const TEXT: Content = { kind: "text" };
const EMPTY: Content = { kind: "empty" };

class ChildPart implements Part {
  content: Content = EMPTY;
  /** Set while hydrating: the next set() adopts the DOM between the markers. */
  hydrating = false;
  // A part can update itself, in its own reactive scope: bound to a thunk from a compiled template, or
  // rendering an item of repeat(). Then only what read the changed data updates. The part is the observer
  // itself, to keep large lists light.
  source: ((part: ChildPart) => unknown) | null = null;
  thunk: (() => unknown) | null = null;
  itemRender: ((item: unknown, index: number) => unknown) | null = null;
  itemValue: unknown;
  itemIndex = 0;
  private dirty = false;
  deps: Map<Set<Observer>, number> | null = null;
  dep: Set<Observer> | null = null;
  depEpoch = 0;
  epoch = 0;
  get eager() {
    return false;
  }

  notify() {
    if (this.dirty || !this.source) return;
    this.dirty = true;
    scheduleFlush(this, this.host ?? this.start);
  }

  flush() {
    // A thunk that re-ran on its own keeps the items of a list it returns (see setKeyed).
    if (!this.dirty || !this.source) return;
    this.refresh(this.source === evalThunk);
    noteRendered(this.options.host);
  }

  private refresh(own: boolean) {
    this.dirty = false;
    const value = runTracked(this, this.source!, this);
    const previous = pauseTracking();
    try {
      this.set(value, own);
    } finally {
      resumeTracking(previous);
    }
  }

  bindThunk(thunk: () => unknown) {
    this.thunk = thunk;
    this.source = evalThunk;
    this.refresh(false);
  }

  unbindThunk() {
    if (this.source !== evalThunk) return;
    this.source = null;
    this.thunk = null;
    stopObserver(this);
  }

  /** Without markers (start and end null), the part is all the content of `host`. */
  readonly host: Node | null;
  /** An item of a list without markers: its content is this one element. Markers are added if that changes. */
  node: Node | null = null;
  /** The text node, while the content is text. */
  textNode: Text | null = null;

  constructor(
    public start: Comment | null,
    public end: Comment | null,
    readonly options: RenderOptions,
    host: Node | null = null,
  ) {
    this.host = host;
  }

  /** Where its nodes go: its host's, or its markers' parent. A part holding a single node has markers
   * made (setNow) before anything asks where to put more. */
  private get parent(): Node {
    return this.host ?? this.start!.parentNode!;
  }

  /** The first node of the part, to insert other items before it. */
  first(): Node {
    return (this.start ?? this.node)!;
  }

  private ensureMarkers() {
    const node = this.node!;
    const parent = node.parentNode!;
    this.start = document.createComment(START);
    this.end = document.createComment(END);
    parent.insertBefore(this.start, node);
    parent.insertBefore(this.end, node.nextSibling);
    this.node = null;
  }

  /** `own`: the value comes from this part's thunk re-running on its own, not from its template re-rendering. */
  set(value: unknown, own = false) {
    refDepth++;
    try {
      this.setNow(value, own);
    } finally {
      if (--refDepth === 0) flushRefs();
    }
  }

  private setNow(value: unknown, own: boolean) {
    if (SERVER_RENDER && this.hydrating) {
      this.hydrating = false;
      try {
        if (hydrate(this, value)) return;
      } catch (e) {
        if (!(e instanceof Mismatch)) throw e;
        warnMismatch(this.start ?? this.host!, e.message);
        // What is cleared is not drawn again as it was: the hosts in it will not render, and what waits for them goes on.
        resumeLeaving(this.host ? [...this.host.childNodes] : nodesBetween(this.start!, this.end!));
      }
      this.clear();
    }
    if (this.node) {
      // An item bounded by its element: an update of the same template keeps it so.
      if (
        value instanceof TemplateResult &&
        this.content.kind === "template" &&
        this.content.instance.prepared === prepare(value.strings)
      ) {
        this.content.instance.update(value.values, lazyOf(value));
        return;
      }
      this.ensureMarkers();
    }
    const type = typeof value;
    if (type === "string" || type === "number" || (type === "boolean" && value) || type === "bigint") {
      this.setText(String(value));
    } else if (value === null || value === undefined || value === false) {
      if (this.content.kind !== "empty") this.clear();
    } else if (value instanceof TemplateResult) {
      const p = prepare(value.strings);
      if (this.content.kind === "template" && this.content.instance.prepared === p) {
        this.content.instance.update(value.values, lazyOf(value));
      } else {
        this.clear();
        const instance = new TemplateInstance(p, this.options);
        const fragment = instance.create();
        instance.update(value.values, lazyOf(value));
        this.insert(fragment);
        this.content = { kind: "template", instance };
      }
    } else if (value instanceof RepeatResult) {
      this.setKeyed(value, own);
    } else if (value instanceof UnsafeHTMLResult) {
      if (this.content.kind === "html" && this.content.markup === value.markup) return;
      this.clear();
      const t = document.createElement("template");
      if (value.svg) {
        t.innerHTML = `<svg>${value.markup}</svg>`;
        const svg = t.content.firstChild!;
        this.insert(svg);
        // Its children, not the wrapper: the part sits inside an <svg> already.
        while (svg.firstChild) svg.parentNode!.insertBefore(svg.firstChild, svg);
        svg.parentNode!.removeChild(svg);
      } else {
        t.innerHTML = value.markup;
        this.insert(t.content);
      }
      this.content = { kind: "html", markup: value.markup };
    } else if (value instanceof Node) {
      if (this.content.kind === "node" && this.content.node === value) return;
      this.clear();
      this.insert(value);
      this.content = { kind: "node", node: value };
    } else if (typeof value !== "string" && typeof (value as Iterable<unknown>)?.[Symbol.iterator] === "function") {
      this.setList([...(value as Iterable<unknown>)]);
    } else {
      this.setText(String(value));
    }
  }

  private setText(text: string) {
    const content = this.content;
    if (content.kind === "text") {
      const node = this.textNode!;
      if (node.data !== text) node.data = text;
    } else if (this.host && content.kind === "empty" && text && !this.host.firstChild) {
      // An empty element this part fills: textContent creates the text node natively.
      this.host.textContent = text;
      this.content = TEXT;
      this.textNode = this.host.firstChild as unknown as Text;
    } else {
      if (content.kind !== "empty") this.clear();
      const node = document.createTextNode(text);
      this.insert(node);
      this.content = TEXT;
      this.textNode = node;
    }
  }

  /** Render an item of repeat(), tracking what it reads. */
  renderItem(render: (item: unknown, index: number) => unknown, value: unknown, index: number) {
    this.itemRender = render;
    this.itemValue = value;
    this.itemIndex = index;
    this.source = renderItemOf;
    this.refresh(false);
  }

  /** Render a new item and append it to `parent`: as its element alone when the item is a template with one root. */
  renderItemInto(parent: Node, render: (item: unknown, index: number) => unknown, value: unknown, index: number, markers: boolean) {
    this.itemRender = render;
    this.itemValue = value;
    this.itemIndex = index;
    this.source = renderItemOf;
    this.dirty = false;
    const result = runTracked(this, renderItemOf, this);
    const previous = pauseTracking();
    try {
      if (!markers && result instanceof TemplateResult) {
        const p = prepare(result.strings);
        if (p.single) {
          const instance = new TemplateInstance(p, this.options);
          const node = instance.create();
          instance.update(result.values, lazyOf(result));
          parent.appendChild(node);
          this.node = node;
          this.content = { kind: "template", instance };
          return;
        }
      }
      this.start = document.createComment(START);
      this.end = document.createComment(END);
      parent.appendChild(this.start);
      parent.appendChild(this.end);
      this.set(result, false);
    } finally {
      resumeTracking(previous);
    }
  }

  /**
   * Keep an item without rendering it again, when the list changed but not the template that made it:
   * the render function comes from the same render, so it would give the same result. An item rendered
   * with its index renders again when the index changes.
   */
  keepItem(render: (item: unknown, index: number) => unknown, value: unknown, index: number) {
    if (this.itemValue !== value || (render.length > 1 && this.itemIndex !== index)) return this.renderItem(render, value, index);
    this.itemRender = render;
    this.itemIndex = index;
  }

  private stopItem() {
    this.source = null;
    this.itemRender = null;
    this.thunk = null;
    stopObserver(this);
  }

  insert(node: Node) {
    this.parent.insertBefore(node, this.end);
  }

  private newChild(): ChildPart {
    const start = document.createComment(START);
    const end = document.createComment(END);
    const parent = this.parent;
    parent.insertBefore(start, this.end);
    parent.insertBefore(end, this.end);
    return new ChildPart(start, end, this.options);
  }

  private setList(items: unknown[]) {
    if (this.content.kind !== "list") {
      this.clear();
      this.content = { kind: "list", parts: [] };
    }
    const parts = this.content.parts;
    items.forEach((item, i) => {
      if (!parts[i]) parts[i] = this.newChild();
      parts[i].set(item);
    });
    while (parts.length > items.length) parts.pop()!.remove();
  }

  private setKeyed(result: RepeatResult, own: boolean) {
    const newKeys = result.keys;
    const newLen = newKeys.length;
    if (DEV && newLen > 1) {
      const seen = new Set<PropertyKey>();
      for (const key of newKeys) {
        if (seen.has(key)) throw new Error(`repeat(): duplicate key ${String(key)}`);
        seen.add(key);
      }
    }
    if (this.content.kind !== "keyed") {
      this.clear();
      this.content = { kind: "keyed", keys: [], parts: [] };
    }
    const oldKeys = this.content.keys;
    const oldParts = this.content.parts;
    const oldLen = oldKeys.length;
    const parts: ChildPart[] = new Array(newLen);
    const { items, render } = result;

    if (newLen === 0) {
      if (oldLen) this.clearKeyed(oldParts);
      this.content = { kind: "keyed", keys: newKeys, parts };
      return;
    }

    const update = (part: ChildPart, j: number) => {
      if (own) part.keepItem(render, items[j], j);
      else part.renderItem(render, items[j], j);
    };
    // Unchanged ends, and ends that swapped places (swapping two items needs no lookup table).
    let start = 0;
    let oldEnd = oldLen - 1;
    let newEnd = newLen - 1;
    for (;;) {
      while (start <= oldEnd && start <= newEnd && oldKeys[start] === newKeys[start]) {
        update((parts[start] = oldParts[start]), start);
        start++;
      }
      while (oldEnd >= start && newEnd >= start && oldKeys[oldEnd] === newKeys[newEnd]) {
        update((parts[newEnd] = oldParts[oldEnd]), newEnd);
        oldEnd--;
        newEnd--;
      }
      if (start < oldEnd && start < newEnd && oldKeys[start] === newKeys[newEnd] && oldKeys[oldEnd] === newKeys[start]) {
        const a = oldParts[start];
        const b = oldParts[oldEnd];
        const after = newEnd + 1 < newLen ? parts[newEnd + 1].first() : this.end;
        b.moveBefore(a.first());
        a.moveBefore(after);
        update((parts[start] = b), start);
        update((parts[newEnd] = a), newEnd);
        start++;
        oldEnd--;
        newEnd--;
        continue;
      }
      break;
    }

    if (start > oldEnd) {
      // Only additions.
      const ref = newEnd + 1 < newLen ? parts[newEnd + 1].first() : this.end;
      if (start <= newEnd) this.createParts(parts, result, start, newEnd, ref);
    } else if (start > newEnd) {
      // Only removals.
      for (let i = start; i <= oldEnd; i++) oldParts[i].remove();
    } else {
      const count = newEnd - start + 1;
      const index = new Map<PropertyKey, number>();
      for (let j = start; j <= newEnd; j++) index.set(newKeys[j], j);
      if (start === 0 && oldEnd === oldLen - 1 && newEnd === newLen - 1 && !oldKeys.some((k) => index.has(k))) {
        // Nothing survives: empty the list in one go and build the new items in one fragment.
        this.clearKeyed(oldParts);
        this.createParts(parts, result, 0, newLen - 1, this.end);
        this.content = { kind: "keyed", keys: newKeys, parts };
        return;
      }
      // For each new position, the old position its part comes from, or -1.
      const sources = new Int32Array(count).fill(-1);
      let moved = false;
      let last = 0;
      for (let i = start; i <= oldEnd; i++) {
        const j = index.get(oldKeys[i]);
        if (j === undefined) {
          oldParts[i].remove();
          continue;
        }
        sources[j - start] = i;
        parts[j] = oldParts[i];
        if (j < last) moved = true;
        else last = j;
      }
      // Parts in the longest increasing run of old positions stay; the others move.
      const stay = moved ? longestIncreasing(sources) : null;
      let s = stay ? stay.length - 1 : -1;
      for (let j = newEnd; j >= start; j--) {
        const ref = j + 1 < newLen ? parts[j + 1].first() : this.end;
        if (sources[j - start] === -1) {
          this.createParts(parts, result, j, j, ref);
          continue;
        }
        const part = parts[j];
        if (own) part.keepItem(render, items[j], j);
        else part.renderItem(render, items[j], j);
        if (stay && (s < 0 || stay[s] !== j - start)) part.moveBefore(ref);
        else s--;
      }
    }
    this.content = { kind: "keyed", keys: newKeys, parts };
  }

  /** Create parts for items[from..to] before ref, in one insertion. */
  private createParts(parts: ChildPart[], result: RepeatResult, from: number, to: number, ref: Node | null) {
    const parent = this.parent;
    const fragment = document.createDocumentFragment();
    // A server render keeps markers around every item, for hydration to find them.
    const markers = SERVER_RENDER && isServerRender();
    for (let i = from; i <= to; i++) {
      const part = new ChildPart(null, null, this.options);
      part.renderItemInto(fragment, result.render, result.items[i], i, markers);
      parts[i] = part;
    }
    parent.insertBefore(fragment, ref);
  }

  /** Remove every item; when they fill the parent, empty it in one go. */
  private clearKeyed(parts: ChildPart[]) {
    for (const part of parts) part.dispose();
    this.removeContent();
  }

  private moveBefore(ref: Node | null) {
    if (this.node) {
      this.node.parentNode!.insertBefore(this.node, ref);
      return;
    }
    const parent = this.start!.parentNode!;
    const nodes: Node[] = [];
    for (let n: Node | null = this.start; n; n = n.nextSibling) {
      nodes.push(n);
      if (n === this.end) break;
    }
    for (const n of nodes) parent.insertBefore(n, ref);
  }

  clear() {
    this.disposeContent();
    this.removeContent();
    this.content = EMPTY;
  }

  /** Remove the nodes of the content; when they fill the parent, empty it in one go. */
  private removeContent() {
    if (this.host) {
      this.host.textContent = "";
      return;
    }
    const start = this.start!;
    const end = this.end!;
    const parent = start.parentNode;
    // Nothing between the markers, or they were already taken out of the DOM.
    if (start.nextSibling === end || !parent) return;
    if (start === parent.firstChild && end === parent.lastChild) {
      parent.textContent = "";
      parent.append(start, end);
    } else if (start.nextSibling!.nextSibling === end) {
      parent.removeChild(start.nextSibling!);
    } else {
      const range = document.createRange();
      range.setStartAfter(start);
      range.setEndBefore(end);
      range.deleteContents();
    }
  }

  private disposeContent() {
    const c = this.content;
    if (c.kind === "template") c.instance.dispose();
    else if (c.kind === "list" || c.kind === "keyed") c.parts.forEach((p) => p.dispose());
  }

  /** Remove the markers too. */
  remove() {
    this.stopItem();
    if (this.node) {
      this.disposeContent();
      this.node.parentNode?.removeChild(this.node);
      this.node = null;
      this.content = EMPTY;
      return;
    }
    this.clear();
    this.start?.remove();
    this.end?.remove();
  }

  dispose() {
    this.stopItem();
    this.disposeContent();
  }
}

/** Hydration: adopt the nodes between the part's markers. Returns false if there is nothing to adopt.
 * A function rather than a method, so a build without server rendering leaves it out. */
function hydrate(part: ChildPart, value: unknown): boolean {
  if (part.host) unwrapResume(part.host);
  const nodes = part.host ? [...part.host.childNodes] : between(part.start!, part.end!);
  if (value === null || value === undefined || value === false) {
    if (nodes.length) throw new Mismatch(`expected nothing, found ${describe(nodes[0])}`);
    return true;
  }
  if (value instanceof TemplateResult) {
    const p = prepare(value.strings);
    const instance = new TemplateInstance(p, part.options);
    const { live, statics } = adopt(p.template.content, nodes);
    instance.bind(live, statics);
    for (const child of instance.parts) if (child instanceof ChildPart) child.hydrating = true;
    instance.update(value.values, lazyOf(value));
    part.content = { kind: "template", instance };
    return true;
  }
  if (
    value instanceof RepeatResult ||
    (typeof value !== "string" &&
      typeof (value as Iterable<unknown>)?.[Symbol.iterator] === "function" &&
      !(value instanceof Node) &&
      !(value instanceof UnsafeHTMLResult))
  ) {
    const groups = childGroups(nodes);
    const parts = groups.map(([s, e]) => {
      const item = new ChildPart(s, e, part.options);
      item.hydrating = true;
      return item;
    });
    if (value instanceof RepeatResult) {
      if (parts.length !== value.keys.length) throw new Mismatch(`expected ${value.keys.length} items, found ${parts.length}`);
      part.content = { kind: "keyed", keys: [], parts: [] };
      parts.forEach((item, i) => item.renderItem(value.render, value.items[i], i));
      part.content = { kind: "keyed", keys: value.keys, parts };
    } else {
      const items = [...(value as Iterable<unknown>)];
      if (parts.length !== items.length) throw new Mismatch(`expected ${items.length} items, found ${parts.length}`);
      parts.forEach((item, i) => item.set(items[i]));
      part.content = { kind: "list", parts };
    }
    return true;
  }
  if (value instanceof UnsafeHTMLResult) {
    // The server's nodes are the markup's: a later render with the same markup leaves them alone.
    checkMarkup(nodes, value);
    part.content = { kind: "html", markup: value.markup };
    return true;
  }
  // A node the app made in the browser: the server's nodes cannot be it, so the part draws it in their place.
  if (value instanceof Node) return false;
  const text = String(value);
  if (nodes.length === 1 && nodes[0].nodeType === 3) {
    const node = nodes[0] as Text;
    if (node.data !== text) {
      // A page cannot hold a NUL (the server wrote U+FFFD, as long) or a carriage return (a parser reads a newline): the text is
      // set back as a client render makes it.
      if (node.data !== text.replace(/\r\n?/g, "\n").replaceAll("\0", "\uFFFD"))
        warnMismatch(node, `expected text "${text}", found "${node.data}"`);
      node.data = text;
    }
    part.content = TEXT;
    part.textNode = node;
    return true;
  }
  if (nodes.length === 0 && text === "") {
    const node = document.createTextNode("");
    part.insert(node);
    part.content = TEXT;
    part.textNode = node;
    return true;
  }
  throw new Mismatch(`expected text "${text}", found ${nodes.map(describe).join(", ") || "nothing"}`);
}

class Mismatch extends Error {}

/** The nodes the server drew for unsafe markup must be what the markup makes in this page, or the host is drawn afresh. */
function checkMarkup(nodes: Node[], value: UnsafeHTMLResult) {
  const template = document.createElement("template");
  template.innerHTML = value.svg ? `<svg>${value.markup}</svg>` : value.markup;
  const made = value.svg ? template.content.firstChild!.childNodes : template.content.childNodes;
  const serialized = (list: Iterable<Node>) => {
    const box = document.createElement("div");
    for (const node of list) box.append(node.cloneNode(true));
    return box.innerHTML;
  };
  if (serialized(nodes) !== serialized(made)) throw new Mismatch(`the unsafe markup is not what the server drew: ${value.markup}`);
}

function nodesBetween(start: Node, end: Node): Node[] {
  const nodes: Node[] = [];
  for (let n = start.nextSibling; n && n !== end; n = n.nextSibling) nodes.push(n);
  return nodes;
}

function warnMismatch(node: Node, message: string) {
  if (import.meta.env?.PROD) return;
  const host = hostOf(node);
  console.warn(`Hydration mismatch${host ? ` in <${host}>` : ""}: ${message}`, node);
}

function hostOf(node: Node): string | null {
  for (let n: Node | null = node.parentNode; n; n = n.parentNode ?? (n as ShadowRoot).host ?? null) {
    if (n.nodeType === 1 && (n as Element).localName.includes("-")) return (n as Element).localName;
  }
  return null;
}

function describe(node: Node): string {
  if (node.nodeType === 1) return `<${(node as Element).localName}>`;
  if (node.nodeType === 3) return `text "${(node as Text).data}"`;
  return `comment "${(node as Comment).data}"`;
}

function anyLazy(lazy: readonly number[], offset: number, count: number): boolean {
  for (let i = 0; i < count; i++) if (lazy[offset + i]) return true;
  return false;
}

function evalThunk(part: ChildPart): unknown {
  return part.thunk!();
}

function renderItemOf(part: ChildPart): unknown {
  return part.itemRender!(part.itemValue, part.itemIndex);
}

/** Indexes into `a` of a longest strictly increasing subsequence, ignoring -1 entries. */
function longestIncreasing(a: Int32Array): number[] {
  const predecessors = new Int32Array(a.length);
  const tails: number[] = [];
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (v === -1) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[tails[mid]] < v) lo = mid + 1;
      else hi = mid;
    }
    predecessors[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const out = new Array<number>(tails.length);
  for (let k = tails.length - 1, i = tails[k]; k >= 0; k--, i = predecessors[i]) out[k] = i;
  return out;
}

function between(start: Node, end: Node): Node[] {
  const nodes: Node[] = [];
  for (let n = start.nextSibling; n && n !== end; n = n.nextSibling) nodes.push(n);
  return nodes;
}

/** Split sibling nodes into `[start, end]` marker pairs of nested child parts. */
function childGroups(nodes: Node[]): [Comment, Comment][] {
  const groups: [Comment, Comment][] = [];
  let start: Comment | null = null;
  let depth = 0;
  for (const n of nodes) {
    if (n.nodeType !== 8) {
      if (!depth && !(n.nodeType === 3 && !(n as Text).data.trim())) throw new Mismatch(`unexpected ${describe(n)} in a list`);
      continue;
    }
    // What lies inside an item's markers is the item's own: the parts at its top level (a text, a list of its own) have markers there.
    const data = (n as Comment).data;
    if (data === START) {
      if (depth++ === 0) start = n as Comment;
    } else if (data === END && --depth === 0) groups.push([start!, n as Comment]);
  }
  return groups;
}

/**
 * Match the template's nodes against live nodes, in the order the template's walker visits them.
 * Child parts in the live DOM contain rendered content, which is skipped over.
 */
function adopt(template: DocumentFragment, live: Node[]): { live: Node[]; statics: Node[] } {
  const out: Node[] = [];
  // The template's own node for each one in `out` (a spread part needs its element as the template wrote it).
  const statics: Node[] = [];
  const matchChildren = (tplNodes: Node[], liveNodes: Node[]) => {
    let li = 0;
    for (let ti = 0; ti < tplNodes.length; ti++) {
      const t = tplNodes[ti];
      const l = liveNodes[li];
      if (t.nodeType === 8) {
        const data = (t as Comment).data;
        if (!l || l.nodeType !== 8) throw new Mismatch(`expected a marker, found ${l ? describe(l) : "nothing"}`);
        if (data === START) {
          out.push(l);
          statics.push(t);
          // find the matching end marker in the live nodes
          let depth = 0;
          let j = li;
          for (; j < liveNodes.length; j++) {
            const n = liveNodes[j];
            if (n.nodeType !== 8) continue;
            const d = (n as Comment).data;
            if (d === START) depth++;
            else if (d === END && --depth === 0) break;
          }
          if (j >= liveNodes.length) throw new Mismatch("unbalanced markers");
          out.push(liveNodes[j]);
          statics.push(tplNodes[ti + 1]);
          ti++; // the template's end marker
          li = j + 1;
          continue;
        }
        out.push(l);
        statics.push(t);
        li++;
        continue;
      }
      if (!l) throw new Mismatch(`expected ${describe(t)}, found nothing`);
      if (t.nodeType === 3) {
        if (l.nodeType !== 3) throw new Mismatch(`expected ${describe(t)}, found ${describe(l)}`);
        if ((l as Text).data !== (t as Text).data) {
          warnMismatch(l, `expected text "${(t as Text).data}", found "${(l as Text).data}"`);
          (l as Text).data = (t as Text).data;
        }
        li++;
        continue;
      }
      if (l.nodeType !== 1 || (l as Element).localName !== (t as Element).localName) {
        throw new Mismatch(`expected ${describe(t)}, found ${describe(l)}`);
      }
      out.push(l);
      statics.push(t);
      // A host the template gives content to, drawn by the server around it: that content is its children again.
      // One that has drawn already (defined first) is left as it is: the mismatch then draws the caller afresh.
      if (t.childNodes.length && (l as Element).localName.includes("-") && !roots.has(l)) putBack(l as Element);
      if (t.childNodes.length) matchChildren([...t.childNodes], [...l.childNodes]);
      li++;
    }
    if (li < liveNodes.length) throw new Mismatch(`unexpected ${describe(liveNodes[li])}`);
  };
  matchChildren([...template.childNodes], live);

  return { live: out, statics };
}

// Refs, once their elements are where the set puts them: a callback ref can
// then measure its element or open a dialog. Pairs of ref and element.
let refDepth = 0;
let pendingRefs: unknown[] = [];
/** What waits for the refs: an element drawn inside another's set (as it
 * connects there) has its rendered() called once its refs are set. */
let afterRefs: (() => void)[] = [];

function flushRefs() {
  if (pendingRefs.length) {
    const list = pendingRefs;
    pendingRefs = [];
    for (let i = 0; i < list.length; i += 2) setRef(list[i], list[i + 1] as Element);
  }
  if (afterRefs.length) {
    const list = afterRefs;
    afterRefs = [];
    for (const run of list) run();
  }
}

/** Run `fn` once the refs of the parts being set are set: now, outside a set. */
export function whenRefsSet(fn: () => void): void {
  if (refDepth === 0) fn();
  else afterRefs.push(fn);
}

// Rendering into a container.

const roots = partRoots<ChildPart>() as WeakMap<Node, ChildPart>;

/** Custom elements a client template gave a part of its own among their children. Their first render
 * adopts nothing: a server's drawing never begins and ends with a caller's part markers. */
const givenParts = new WeakSet<Node>();

/** Whether a client template gave `el` a part of its own among its children: they are then never a server's drawing. */
export function takesParts(el: Node): boolean {
  return givenParts.has(el);
}

/** Whether `el`'s children start and end with the markers resuming placed around a server's drawing, to adopt. */
export function serverDrawn(el: Node): boolean {
  if (!SERVER_RENDER || givenParts.has(el)) return false;
  // A resumable page's drawing has no markers: they are put where its host's record says (src/resume/client.ts).
  resumeContainer(el as Element);
  const first = el.firstChild;
  const last = el.lastChild;
  // Only the markers resuming made from the host's record count: markers that arrived in the page's HTML are not a drawing to adopt.
  return !!first && !!last && first !== last && isMade(first) && isMade(last);
}

/**
 * Render `value` into `container`. The first render adopts server-rendered children
 * (marked with comment markers) instead of creating new nodes.
 */
export function render(value: unknown, container: Element | ShadowRoot | DocumentFragment, options: RenderOptions) {
  let part = roots.get(container);
  const first = !part;
  if (!part) {
    if (serverDrawn(container)) {
      part = new ChildPart(container.firstChild as Comment, container.lastChild as Comment, options);
      part.hydrating = true;
    } else {
      const start = document.createComment(START);
      const end = document.createComment(END);
      container.insertBefore(end, container.firstChild);
      container.insertBefore(start, end);
      part = new ChildPart(start, end, options);
    }
    roots.set(container, part);
  }
  part.set(value);
  if (first) resumeAwake(container as Element);
}

/** The markers around what was rendered into `container`, if anything was. */
export function renderedRange(container: Node): [Comment, Comment] | null {
  const part = roots.get(container);
  return part?.start && part.end ? [part.start, part.end] : null;
}

/** Dispose refs of what was rendered into `container`. */
export function unrender(container: Node) {
  const part = roots.get(container);
  if (!part) return;
  roots.delete(container);
  // Stop every binding and remove what was rendered; rendering again starts fresh.
  part.remove();
}
