import { createObserver, reactive, runTracked, stopObserver, untracked } from "./reactivity.ts";
import { render as renderTemplate, renderedRange, SLOT_HOST, unrender, whenRefsSet, type Template } from "./template.ts";
import { COMMIT, RENDERED, noteRendered, reportError, scheduleRender, withCurrentElement } from "./scheduler.ts";
import { LightSlots } from "./slots.ts";
import { isServerRender } from "./ssr.ts";
import { InjectEvent, attachContainer, type ContainerImpl, type ContainerModule, type Token } from "./container.ts";
import { SERVER_RENDER, HOT } from "./flags.ts";

export type PropKind = "string" | "number" | "boolean" | "other";

/** What the Vite plugin knows about a component, written by `__ekComponent`. */
export interface ComponentMeta {
  kind: "view" | "ui";
  tag: string;
  token?: string;
  props: Record<string, PropKind>;
}

export const META = Symbol("earkeep.meta");
const PROPS: unique symbol = Symbol.for("earkeep.props") as never;

/** The setter `key` has on `proto` or a prototype above it, short of
 * HTMLElement's own (an element's DOM properties are no one's to re-set). */
function setterOf(proto: object | null, key: string): ((v: unknown) => void) | undefined {
  for (let p = proto; p && p !== HTMLElement.prototype; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, key);
    if (d) return d.set;
  }
  return undefined;
}

const attributeName = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export function metaOf(ctor: unknown): ComponentMeta | undefined {
  return (ctor as Record<symbol, ComponentMeta> | undefined)?.[META];
}

/** Called by generated code right after a component class. */
export function defineComponent(ctor: typeof BaseElement, meta: ComponentMeta) {
  Object.defineProperty(ctor, META, { value: meta, configurable: true });
  if (!Object.hasOwn(ctor, "tag")) (ctor as { tag?: string }).tag = meta.tag;
  meta.tag = (ctor as { tag?: string }).tag ?? meta.tag;
  for (const key of Object.keys(meta.props)) {
    if (Object.getOwnPropertyDescriptor(ctor.prototype, key)) continue;
    Object.defineProperty(ctor.prototype, key, {
      configurable: true,
      enumerable: true,
      get(this: BaseElement) {
        return this[PROPS][key];
      },
      set(this: BaseElement, value: unknown) {
        this[PROPS][key] = value;
      },
    });
  }
}

const waiting = new WeakMap<BaseElement, Set<BaseElement>>();
/** Elements that are set up, for hot updates. */
const live = new Set<BaseElement>();

/** After hot code changes: give live elements their new styles and render them again. */
export function refreshLive(ctor?: Function) {
  for (const el of live) if (!ctor || el instanceof ctor) el.hotUpdate();
}

abstract class BaseElement extends HTMLElement {
  /** Render into a shadow root instead of light DOM. Default: false. */
  static shadow?: boolean | ShadowRootInit;
  /** Stylesheets adopted by the shadow root. Only used when `shadow` is set. */
  static styles?: CSSStyleSheet[];
  /** Custom element name. Derived from the class name at build time; set it only to override. */
  static tag?: string;

  static get observedAttributes(): string[] {
    const meta = metaOf(this);
    if (!meta) return [];
    return Object.entries(meta.props)
      .filter(([, kind]) => kind !== "other")
      .map(([key]) => attributeName(key));
  }

  [PROPS]: Record<string, unknown>;
  #observer = createObserver(() => scheduleRender(this.#update, this));
  #connected = false;
  #teardown: Promise<void> | null = null;

  constructor() {
    super();
    this[PROPS] = reactive({});
    // Props set on the element before it was upgraded.
    const meta = metaOf(this.constructor);
    for (const key of Object.keys(meta?.props ?? {})) {
      if (Object.hasOwn(this, key)) {
        const value = (this as unknown as Record<string, unknown>)[key];
        delete (this as unknown as Record<string, unknown>)[key];
        this[PROPS][key] = value;
      }
    }
    // Accessors set before it was upgraded (a select's `options`, then its
    // `value`): own data properties now, hiding the class's setters. Taken
    // off, and set again through the setters once the subclass's fields
    // exist (`#replay`), in the order they were set.
    for (const key of Object.keys(this)) {
      if (!setterOf(Object.getPrototypeOf(this), key)) continue;
      const own = this as unknown as Record<string, unknown>;
      (this.#early ??= []).push([key, own[key]]);
      delete own[key];
    }
    if (this.#early) queueMicrotask(() => this.#replay());
  }

  /** Accessors set before the upgrade, not yet set again. */
  #early: [string, unknown][] | null = null;

  /** Set the accessors set before the upgrade again, now through their
   * setters: on connecting (before the first render), or a moment after the
   * upgrade for an element not in the page. */
  #replay(): void {
    const early = this.#early;
    if (!early) return;
    this.#early = null;
    for (const [key, value] of early) (this as unknown as Record<string, unknown>)[key] = value;
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null) {
    const meta = metaOf(this.constructor);
    if (!meta) return;
    for (const [key, kind] of Object.entries(meta.props)) {
      if (attributeName(key) !== name) continue;
      this[PROPS][key] = kind === "boolean" ? value !== null : value === null ? undefined : kind === "number" ? Number(value) : value;
    }
  }

  connectedCallback() {
    if (this.#connected) {
      // Moved within the page: keep everything.
      this.#teardown = null;
      return;
    }
    const ancestor = this.pendingAncestor();
    if (ancestor) {
      // Some DOM implementations connect descendants before their ancestors. Wait for the
      // nearest component above to render first: it may own the container or set our props.
      let list = waiting.get(ancestor);
      if (!list) waiting.set(ancestor, (list = new Set()));
      list.add(this);
      return;
    }
    this.#connected = true;
    this.#teardown = null;
    this.#replay();
    if (HOT) live.add(this);
    try {
      withCurrentElement(this, () => {
        untracked(() => this.setup());
        this.#update();
      });
    } catch (error) {
      reportError(error, this);
    }
    const waiters = waiting.get(this);
    if (waiters) {
      waiting.delete(this);
      const ordered = [...waiters].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      for (const el of ordered) if (el.isConnected && !el.isSetUp) el.connectedCallback();
    }
  }

  disconnectedCallback() {
    const pending = (this.#teardown = Promise.resolve().then(() => {
      if (this.#teardown !== pending || this.isConnected) return;
      this.#teardown = null;
      this.#connected = false;
      live.delete(this);
      stopObserver(this.#observer);
      this.#slots?.stop();
      if (this.#shadowRoot || !(this.constructor as typeof BaseElement).shadow) unrender(this.renderRoot);
      this.#options = null;
      this.teardown();
    }));
  }

  /** Used by hot module replacement. */
  hotUpdate() {
    const ctor = this.constructor as typeof BaseElement;
    if (ctor.shadow && this.#shadowRoot) this.#shadowRoot.adoptedStyleSheets = [...(ctor.styles ?? [])];
    this.#update();
  }

  /** Whether this element has connected and rendered. */
  get isSetUp() {
    return this.#connected;
  }

  private pendingAncestor(): BaseElement | null {
    for (let n: Node | null = this.parentNode; n; n = n.parentNode ?? (n as ShadowRoot).host ?? null) {
      if (n instanceof BaseElement) return n.isConnected && !n.isSetUp ? n : null;
    }
    return null;
  }

  #shadowRoot: ShadowRoot | null = null;
  #options: { host: BaseElement; delegate: Node } | null = null;

  /** The root that rendered content goes into. */
  protected get renderRoot(): Element | ShadowRoot {
    const ctor = this.constructor as typeof BaseElement;
    if (!ctor.shadow) return this;
    if (!this.#shadowRoot) {
      const init: ShadowRootInit = ctor.shadow === true ? { mode: "open" } : ctor.shadow;
      // A declarative shadow root from the server render: keep its content for hydration.
      let root = this.shadowRoot;
      if (!root && init.mode === "closed" && typeof this.attachInternals === "function") {
        try {
          root = this.attachInternals().shadowRoot;
        } catch {
          root = null;
        }
      }
      if (root) {
        for (const style of root.querySelectorAll("style[data-earkeep-style]")) style.remove();
      } else {
        root = this.attachShadow(init);
      }
      if (ctor.styles?.length) root.adoptedStyleSheets = [...ctor.styles];
      // The renderer serializes closed shadow roots too.
      if (SERVER_RENDER && init.mode === "closed" && isServerRender())
        Object.defineProperty(this, Symbol.for("earkeep.shadowRoot"), { value: root });
      this.#shadowRoot = root;
    }
    return this.#shadowRoot;
  }

  protected abstract setup(): void;
  protected abstract teardown(): void;
  protected abstract renderTemplate(): Template;

  #update = () => {
    if (!this.#connected) return;
    withCurrentElement(this, () => {
      const result = runTracked(this.#observer, () => this.renderTemplate());
      const root = this.renderRoot;
      // Events are delegated to the root the template's elements live in: this element's shadow root, or the
      // tree this element is in.
      this.#options ??= { host: this, delegate: root instanceof ShadowRoot ? root : this.getRootNode() };
      // Light DOM: the children it was given before its first render are its
      // content for its `<slot>`s (slots.ts).
      if (root === this && !this.#slots && !renderedRange(this)) this.#slots = new LightSlots(this);
      untracked(() => renderTemplate(result, root, this.#options!));
      // Drawn inside another element's set (as it connects there), its refs
      // wait for that set to finish: so does its rendered().
      whenRefsSet(() => noteRendered(this));
    });
  };

  #slots: LightSlots | null = null;

  /** As a render commits: the given content into the `<slot>`s the templates drew (slots.ts). */
  [COMMIT]() {
    if ((this as { [SLOT_HOST]?: boolean })[SLOT_HOST]) this.#slots?.fill();
  }

  /** Called after each render has committed, the DOM up to date, tracking
   * nothing: for what must measure or touch the DOM once drawn (place a
   * popover, keep a row in sight, take the focus). It is handed what
   * `render` was. What it needs from the ViewModel, `render` reads, so a
   * change to it renders again. */
  protected rendered?(...args: never[]): void;

  /** What `rendered()` is handed: the ViewModel and props, or the props. */
  protected abstract renderedArgs(): unknown[] | null;

  [RENDERED]() {
    const args = this.renderedArgs();
    if (args) (this.rendered as ((...a: unknown[]) => void) | undefined)?.(...args);
  }
}

const connections = new WeakMap<object, number>();

/** A component that renders a ViewModel and its props. */
export abstract class ViewElement<VM extends object, P extends object = {}> extends BaseElement {
  /** The container this element owns: a module of provider functions, `import * as container from "./TodoApp.container"`. */
  static container?: ContainerModule;

  /** Type-only: lets TypeScript infer VM and P from a view element class. */
  declare readonly "~types"?: { vm: VM; props: P };

  #vm: VM | null = null;
  #release: (() => void) | undefined;
  #container: ContainerImpl | null = null;

  abstract render(vm: VM, props: P): Template;

  protected setup() {
    const ctor = this.constructor as typeof ViewElement;
    const meta = metaOf(ctor);
    if (!meta?.token) throw new Error(`<${this.localName}> was not processed by the Earkeep Vite plugin`);
    if (ctor.container && !this.#container) {
      this.#container = attachContainer(this, ctor.container, this[PROPS]);
    }
    void this.renderRoot;
    const event = new InjectEvent<VM>(meta.token as Token<VM>, this);
    this.dispatchEvent(event);
    if (event.error) {
      this.#container?.stop();
      this.#container = null;
      const message = event.error instanceof Error ? event.error.message : String(event.error);
      throw new Error(`<${this.localName}> could not get ${meta.token}: ${message}`, { cause: event.error });
    }
    if (!event.handled) {
      this.#container?.stop();
      this.#container = null;
      throw new Error(
        `<${this.localName}> asked for ${meta.token} and nothing provides it. Is it inside the element whose container provides it?`,
      );
    }
    this.#vm = event.instance!;
    this.#release = event.release;
    const count = connections.get(this.#vm) ?? 0;
    connections.set(this.#vm, count + 1);
    if (count === 0) (this.#vm as Partial<OnConnect>).connected?.();
  }

  protected teardown() {
    const vm = this.#vm;
    if (vm) {
      // Counted as it connected (setup()).
      const count = connections.get(vm)! - 1;
      connections.set(vm, count);
      if (count === 0) (vm as Partial<OnDisconnect>).disconnected?.();
    }
    this.#release?.();
    this.#vm = null;
    const container = this.#container;
    this.#container = null;
    if (container) container.stop().catch((e) => reportError(e, this));
  }

  protected renderTemplate(): Template {
    return this.render(this.#vm!, this[PROPS] as P);
  }

  /** Called after each render has committed, with the ViewModel and props
   * `render` was handed (see `BaseElement.rendered`). */
  protected rendered?(vm: VM, props: P): void;

  protected renderedArgs(): unknown[] | null {
    return this.#vm ? [this.#vm, this[PROPS]] : null;
  }
}

/** A component that renders only its props, like a native control. */
export abstract class UIElement<P extends object = {}> extends BaseElement {
  /** Type-only: lets TypeScript infer P from a UI element class. */
  declare readonly "~types"?: { props: P };

  abstract render(props: P): Template;

  protected setup() {
    void this.renderRoot;
  }

  protected teardown() {}

  protected renderTemplate(): Template {
    return this.render(this[PROPS] as P);
  }

  /** Called after each render has committed, with the props `render` was
   * handed (see `BaseElement.rendered`). */
  protected rendered?(props: P): void;

  protected renderedArgs(): unknown[] {
    return [this[PROPS]];
  }
}

export interface OnConnect {
  connected(): void;
}

export interface OnDisconnect {
  disconnected(): void;
}

export type ViewElementClass<VM extends object = object, P extends object = {}> = abstract new () => ViewElement<VM, P>;
export type UIElementClass<P extends object = {}> = abstract new () => UIElement<P>;
export type ComponentClass = ViewElementClass<any, any> | UIElementClass<any>;
