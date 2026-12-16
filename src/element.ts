import { batch, createObserver, reactive, runTracked, stopObserver, untracked } from "./reactivity.ts";
import { render as renderTemplate, renderedRange, serverDrawn, SLOT_HOST, unrender, whenRefsSet, type Template } from "./template.ts";
import { COMMIT, RENDERED } from "./queue.ts";
import { reportError, withCurrentElement } from "./errors.ts";
import { flushRenders, noteRendered, scheduleRender } from "./scheduler.ts";
import { LightSlots } from "./slots.ts";
import { isServerRender, PendingTaskEvent } from "./server_render.ts";
import { InjectEvent, type Token } from "./container.ts";
import { DEV, SERVER_RENDER, HOT } from "./flags.ts";
import { resolveHost, resumeFailed } from "./resume/client.ts";
import { IS_PROP, REST_SET } from "./spread.ts";
import { META, metaOf, type ComponentMeta } from "./meta.ts";
export { META, metaOf, type ComponentMeta, type PropKind } from "./meta.ts";
import { EMPTY_SPEC, Overlay, PROPS_OVERLAY, missingHint, overlaySpecOf } from "./overlay.ts";

/** What a component is given beyond the props it declares: undeclared properties (`.title=${x}`, a spread) and
 * attributes (`data-*`, `aria-*`, `class`, `style`) set at its use site. Read from `props.rest`, in a render
 * or a ViewModel, and handed on with `${spread(props.rest)}`. */
export type Rest = Readonly<Record<string, unknown>>;

/** What a component's `render` is handed beside the props it declares. */
export interface RestProps {
  readonly rest: Rest;
}

const REST: unique symbol = Symbol("earkeep.rest") as never;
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

/** The setters defineComponent makes for declared props: a setter not in here is a class's own. */
const propSetters = new WeakSet<object>();

function propSetter(key: string) {
  const set = function (this: BaseElement, value: unknown) {
    if (DEV && typeof value === "function") warnFunctionProp(this, key);
    this[PROPS][key] = value;
  };
  propSetters.add(set);
  return set;
}

const attributeName = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Called by generated code right after a component class. */
export function defineComponent(ctor: typeof BaseElement, meta: ComponentMeta) {
  Object.defineProperty(ctor, META, { value: meta, configurable: true });
  if (!Object.hasOwn(ctor, "tag")) (ctor as { tag?: string }).tag = meta.tag;
  meta.tag = (ctor as { tag: string }).tag;
  for (const key of Object.keys(meta.props)) {
    if (Object.getOwnPropertyDescriptor(ctor.prototype, key)) continue;
    Object.defineProperty(ctor.prototype, key, {
      configurable: true,
      enumerable: true,
      get(this: BaseElement) {
        return this[PROPS][key];
      },
      set: propSetter(key),
    });
  }
}

const warnedFunctionProps = new Set<string>();

/** A function reached a prop at run time (a spread, an assignment, a template the build did not see): props carry data
 * (BLD-13). Said once for each prop of each element. */
function warnFunctionProp(el: BaseElement, key: string) {
  const id = `${el.localName}.${key}`;
  if (warnedFunctionProps.has(id)) return;
  warnedFunctionProps.add(id);
  console.warn(
    `<${el.localName}>.${key} was given a function. A prop carries data: the element sends an event for what happened, and the parent binds a handler to it with @event (BLD-13).`,
  );
}

const waiting = new WeakMap<BaseElement, Set<BaseElement>>();
/** What `renderTemplate` returns to leave the server's markup as it is. */
const KEEP = Symbol("earkeep.keep") as unknown as Template;
const NOTHING = "" as unknown as Template;
/** Elements that are set up, for hot updates. */
const live = new Set<BaseElement>();

/** After hot code changes: give live elements their new styles and render them again. */
export function refreshLive(ctor?: Function) {
  // A copy, and only what is in the page: an element a render makes meanwhile is new, one removed and waiting for
  // its teardown is not to be connected again.
  for (const el of [...live]) if (el.isConnected && (!ctor || el instanceof ctor)) el.hotUpdate();
}

/** The events an element declares: a map of name to detail type (`void` for none), written as a type alias. A name the DOM
 * already has (`click`, `close`) is refused, so a declared event is never one a native element also sends. `input` is the
 * one exception: it is the event a bound element sends its new value with (`bind`), its `detail` the value. */
export type EventMap = { [name: string]: unknown } & { [K in Exclude<keyof HTMLElementEventMap, "input">]?: never };

/** What a call to `emit` may override of its `CustomEvent`: the options a native UI event has. */
export interface EmitInit {
  bubbles?: boolean;
  cancelable?: boolean;
  composed?: boolean;
}

/** The arguments after the name: the detail and the options. The detail is left out of a `void` event (which only takes
 * `undefined` there) and optional when `undefined` is one of its values; `any` takes anything. */
export type EmitArgs<D> = 0 extends 1 & D
  ? [detail?: any, init?: EmitInit]
  : [D] extends [void]
    ? [detail?: undefined, init?: EmitInit]
    : [undefined] extends [D]
      ? [detail?: D, init?: EmitInit]
      : [detail: D, init?: EmitInit];

/** The event a parent's handler receives for a declared detail. A `CustomEvent` made with no detail has `null` as its
 * `detail`, so that is what a `void` event's is, and what `undefined` among the values of another becomes. */
export type DeclaredEvent<D> = 0 extends 1 & D
  ? CustomEvent<any>
  : [D] extends [void]
    ? CustomEvent<null>
    : [undefined] extends [D]
      ? CustomEvent<Exclude<D, undefined | void> | null>
      : CustomEvent<D>;

abstract class BaseElement<E extends EventMap = any> extends HTMLElement {
  /** Type-only: each declared event as the `CustomEvent` a parent's handler receives. */
  declare readonly "~events"?: { [K in keyof E]: DeclaredEvent<E[K]> };

  /** Send a declared event from this element: a `CustomEvent` with `detail`, which bubbles, can be cancelled and crosses
   * shadow roots like a native UI event (`click`); `init` overrides any of the three. Returns what `dispatchEvent` returns. */
  protected emit<K extends keyof E & string>(type: K, ...[detail, init]: EmitArgs<E[K]>): boolean {
    return this.dispatchEvent(
      new CustomEvent(type, {
        bubbles: init?.bubbles ?? true,
        cancelable: init?.cancelable ?? true,
        composed: init?.composed ?? true,
        detail,
      }),
    );
  }

  /** The listener that sends a declared event, for markup: `@click=${this.emits("back")}`. Takes `emit`'s arguments. The
   * function is new on every render, which a part allows: it keeps its one listener and calls the newest handler. */
  protected emits<K extends keyof E & string>(type: K, ...args: EmitArgs<E[K]>): () => void {
    return () => void this.emit(type, ...args);
  }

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
  /** The lifetime `connected()` was given: aborted in teardown. */
  #lifetime: AbortController | null = null;

  constructor() {
    super();
    // `rest` is a getter that makes the record when first read, so an element that never reads it pays for
    // nothing. Not enumerable, and the object stays plain data, which is what makes it observable.
    this[PROPS] = reactive(Object.defineProperty({}, "rest", { get: () => this[REST]() }));
    // Props set on the element before it was upgraded.
    const meta = metaOf(this.constructor);
    for (const key of Object.keys(meta?.props ?? {})) {
      // A prop the class has its own accessor for is set again through it below (EL-3).
      const own = setterOf(Object.getPrototypeOf(this), key);
      if (Object.hasOwn(this, key) && !(own && !propSetters.has(own))) {
        const value = (this as unknown as Record<string, unknown>)[key];
        delete (this as unknown as Record<string, unknown>)[key];
        this[PROPS][key] = value;
      }
    }
    // Accessors set before it was upgraded (a select's `options`, then its
    // `value`): own data properties now, hiding the class's setters. Taken
    // off, and set again through the setters once the subclass's fields
    // exist (`replayEarly`), in the order they were set.
    for (const key of Object.keys(this)) {
      if (!setterOf(Object.getPrototypeOf(this), key)) {
        // Not a declared prop, nor an accessor: it stays as it was set, and is a rest prop too.
        this.#restProps.set(key, (this as unknown as Record<string, unknown>)[key]);
        continue;
      }
      const own = this as unknown as Record<string, unknown>;
      const entry: [string, unknown] = [key, own[key]];
      (this.#early ??= []).push(entry);
      // Until the replay the own property stands in for the class's accessor: it reads as what was set, and a
      // set after the upgrade (the newest value) takes the entry out and goes through the class's setter.
      Object.defineProperty(this, key, {
        configurable: true,
        enumerable: true,
        get: () => entry[1],
        set: (value: unknown) => {
          this.#early!.splice(this.#early!.indexOf(entry), 1);
          delete own[key];
          own[key] = value;
        },
      });
    }
  }

  /** Properties set on the element that no prop declares, by name. */
  #restProps = new Map<string, unknown>();
  /** The rest props as a record, made when first read. */
  #rest: Record<string, unknown> | null = null;
  #restWatch: MutationObserver | null = null;

  [REST](): Rest {
    if (!this.#rest) {
      this.#rest = reactive<Record<string, unknown>>({});
      this.#takeRest();
      this.#watchRest();
    }
    return this.#rest;
  }

  #watchRest() {
    // A server render draws the attributes there are and does not watch them.
    if (this.#restWatch || (SERVER_RENDER && isServerRender())) return;
    this.#restWatch = new MutationObserver(() => this.#takeRest());
    this.#restWatch.observe(this, { attributes: true });
  }

  /** The record up to date with the element's attributes (but its props' and its `slot`) and the properties set. */
  #takeRest() {
    const record = this.#rest!;
    // Every declared prop's attribute name, an object prop's too, though it is not observed; `id` stays with the host.
    const declared = new Set(Object.keys(metaOf(this.constructor)?.props ?? {}).map(attributeName));
    const next: Record<string, unknown> = {};
    for (const { name, value } of this.attributes) if (name !== "slot" && name !== "id" && !declared.has(name)) next[name] = value;
    for (const [key, value] of this.#restProps) next[key] = value;
    untracked(() =>
      batch(() => {
        for (const key of Object.keys(record)) if (!(key in next)) delete record[key];
        for (const [key, value] of Object.entries(next)) if (record[key] !== value) record[key] = value;
      }),
    );
  }

  /** Called by `.name=${value}` and spreads: a name that is nothing of the element's (no prop, field, accessor or DOM
   * property) is a rest prop, and true is returned; for any other the caller assigns the property. */
  [REST_SET](key: string, value: unknown): boolean {
    if (key in this) {
      // A field or accessor is assigned by the caller. A property set before the upgrade is a rest prop as well, and
      // keeps up with the value.
      if (this.#restProps.has(key)) {
        if (value === undefined) this.#restProps.delete(key);
        else this.#restProps.set(key, value);
        if (this.#rest) this.#takeRest();
      }
      return false;
    }
    if (DEV && typeof value === "function") warnFunctionProp(this, key);
    if (value === undefined) this.#restProps.delete(key);
    else this.#restProps.set(key, value);
    if (this.#rest) this.#takeRest();
    return true;
  }

  /** Whether `key` is a prop this element declares. */
  [IS_PROP](key: string) {
    return Object.hasOwn(metaOf(this.constructor)?.props ?? {}, key);
  }

  /** Accessors set before the upgrade, not yet set again. */
  #early: [string, unknown][] | null = null;

  /** Set the accessors set before the upgrade again, now through their
   * setters: on connecting, after `setup()` (so a setter may read the
   * ViewModel) and before the first render. An element that never connects
   * keeps them pending, and reads them as they were set. A value set after
   * the upgrade replaces the pending one. */
  protected replayEarly(): void {
    const early = this.#early;
    if (!early) return;
    const own = this as unknown as Record<string, unknown>;
    // One at a time, from a copy: a setter that sets a name still pending takes that entry out (the newest value
    // wins), so it is no longer there when its turn comes.
    for (const entry of [...early]) {
      const at = early.indexOf(entry);
      if (at < 0) continue;
      early.splice(at, 1);
      delete own[entry[0]];
      own[entry[0]] = entry[1];
    }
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
    // A resumable page without the head bootstrap: the host's script is read before anything of the host changes.
    if (SERVER_RENDER) resolveHost(this);
    if (this.#rest) {
      this.#takeRest();
      this.#watchRest();
    }
    if (HOT) live.add(this);
    try {
      withCurrentElement(this, () => {
        untracked(() => this.setup());
        untracked(() => this.replayEarly());
        this.#update();
      });
    } catch (error) {
      reportError(error, this);
      // A host that cannot render is not asleep: no event is to wake it.
      resumeFailed(this);
    }
    this.releaseWaiters();
  }

  /** Set up the descendants that connected while this element was not set up yet. */
  protected releaseWaiters() {
    const waiters = waiting.get(this);
    if (waiters) {
      waiting.delete(this);
      const ordered = [...waiters].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      for (const el of ordered) if (el.isConnected && !el.isSetUp) el.connectedCallback();
    }
  }

  protected dropWaiters() {
    waiting.delete(this);
  }

  disconnectedCallback() {
    const pending = (this.#teardown = Promise.resolve().then(() => {
      if (this.#teardown !== pending || this.isConnected) return;
      this.#teardown = null;
      // After the move grace period, before the ViewModel is let go of (LC-16). An abort listener that puts
      // the element back keeps it: it connects again with a new signal.
      const lifetime = this.#lifetime;
      this.#lifetime = null;
      abortLifetime(lifetime, this);
      if (this.isConnected) {
        this.#connect();
        return;
      }
      this.#connected = false;
      live.delete(this);
      stopObserver(this.#observer);
      // The record stays, for whatever kept it: it is brought up to date when the element comes back.
      this.#restWatch?.disconnect();
      this.#restWatch = null;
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
    // The class may have a new `connected`: what the old one started ends, and the new one starts what it starts.
    const lifetime = this.#lifetime;
    this.#lifetime = null;
    abortLifetime(lifetime, this);
    this.#update();
    if (lifetime) this.#connect();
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
          if (DEV && this.hasAttribute("wake"))
            console.warn(
              `<${this.localName}> called attachInternals() itself before it rendered, so it cannot reach the closed shadow root a server may have drawn: the root is drawn again (SSR-26). Leave attachInternals() to the framework in an element with a closed root, or use an open root.`,
            );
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
      if (result === KEEP) return;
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

  /** Called once the element is set up and has committed its first render with what it needs (a ViewElement:
   * once its ViewModel is there), with that and a signal that aborts when the element is torn down: not on
   * a move within the page. Listen, watch and start timers here with the signal and there is nothing to stop. */
  protected connected?(...args: never[]): void;

  [RENDERED]() {
    const args = this.renderedArgs();
    if (!args) return;
    this.#connect(args);
    (this.rendered as ((...a: unknown[]) => void) | undefined)?.(...args);
  }

  /** Calls `connected` with a new lifetime, once per lifetime. */
  #connect(args = this.renderedArgs()) {
    if (!args || this.#lifetime || !this.#connected || !this.connected || (SERVER_RENDER && isServerRender())) return;
    const lifetime = (this.#lifetime = new AbortController());
    try {
      (this.connected as (...a: unknown[]) => void)(...args, lifetime.signal);
    } catch (error) {
      reportError(error, this);
    }
  }
}

const connections = new WeakMap<object, number>();
const lifetimes = new WeakMap<object, AbortController>();

/** Aborts a lifetime. A listener that throws is reported, and what comes next in a teardown still happens. */
function abortLifetime(lifetime: AbortController | null | undefined, host: Element) {
  try {
    lifetime?.abort();
  } catch (error) {
    reportError(error, host);
  }
}

/** A component that renders a ViewModel and its props. */
export abstract class ViewElement<VM extends object, P extends object = {}, E extends EventMap = {}> extends BaseElement<E> {
  /** Type-only: lets TypeScript infer VM, P and E from a view element class. */
  declare readonly "~types"?: { vm: VM; props: P; events: E };

  #vm: VM | null = null;
  /** The last ViewModel this view had, kept past teardown for `this.vm` in a method that was awaiting. */
  #last: VM | null = null;
  /** Why setup failed, handed back by `this.vm` rather than a "not there yet". */
  #failure: Error | null = null;
  #release: (() => void) | undefined;
  #overlay: Overlay | null = null;

  abstract render(vm: VM, props: P & RestProps): Template;

  /** Drawn in place of `render` while the ViewModel is loading. A view without it uses the nearest view
   * above that has one; with none on the way, it draws nothing. Handed the view that is waiting. */
  renderLoading?(waiting: HTMLElement): Template;

  /** Drawn in place of `render` when loading the ViewModel failed; cascades like `renderLoading`. */
  renderError?(error: unknown, waiting: HTMLElement): Template;

  /** "ready" once `#vm` is set. Reactive: a change renders again. */
  #phase = reactive<{ state: "ready" | "loading" | "error"; error?: unknown }>({ state: "ready" });
  /** Bumped when a load is given up on (teardown), so its late answer is dropped. */
  #load = 0;
  /** The server's markup is left in place, waiting for the model. */
  #kept: Template | null = null;

  get isSetUp() {
    return super.isSetUp && this.#phase.state === "ready";
  }

  /** The ViewModel this view is drawn over, for a method of the view (an event handler passed by path, a public method
   * something outside calls), so the view keeps no field of its own for it. After teardown it stays the last one the
   * view had, so a method that awaited and then reads it still works. Throws before the first one is there (while it
   * loads: ask `isSetUp` first), and throws the failure itself when getting it failed. In `render`, read the
   * parameter, which is the tracked read. */
  protected get vm(): VM {
    const vm = this.#vm ?? this.#last;
    if (vm) return vm;
    if (this.#failure) throw this.#failure;
    if (this.#phase.state === "error") throw this.#phase.error;
    throw new Error(`<${this.localName}>: this.vm was read before its ViewModel is there. Check isSetUp first.`);
  }

  /** The element's props as they are now, live and tracked like the `props` of `connected`. Read only: a prop is
   * set from outside. */
  protected get props(): Readonly<P & RestProps> {
    return this[PROPS] as P & RestProps;
  }

  /** Not while the ViewModel is still on its way: a setter may read it, so the replay waits for `#wait`. */
  protected replayEarly(): void {
    if (this.#phase.state === "ready") super.replayEarly();
  }

  protected setup() {
    const ctor = this.constructor as typeof ViewElement;
    const meta = metaOf(ctor);
    if (!meta?.token) throw new Error(`<${this.localName}> was not processed by the Earkeep Vite plugin`);
    // A view that provides services has an overlay for them, made as it connects.
    const spec = overlaySpecOf(ctor);
    if (spec && !this.#overlay) this.#overlay = new Overlay(this, spec, { props: this[PROPS] });
    void this.renderRoot;
    const event = new InjectEvent<VM>(meta.token as Token<VM>, this);
    this.dispatchEvent(event);
    this.#failure = null;
    this.#last = null;
    if (event.error) {
      this.#drop();
      const message = event.error instanceof Error ? event.error.message : String(event.error);
      throw (this.#failure = new Error(`<${this.localName}> could not get ${meta.token}: ${message}`, { cause: event.error }));
    }
    if (!event.handled) {
      this.#drop();
      throw (this.#failure = new Error(
        `<${this.localName}> asked for ${meta.token} and nothing provides it. Is it inside the element whose container provides it?${missingHint(meta.token)}`,
      ));
    }
    if (event.pending) {
      this.#wait(event);
      return;
    }
    this.#adopt(event);
  }

  /** The overlay that holds what is built for this view's props: its own when it provides services, else one made now. */
  [PROPS_OVERLAY](): Overlay {
    return (this.#overlay ??= new Overlay(this, EMPTY_SPEC, { props: this[PROPS] }));
  }

  /** Stop what setup() started, when it fails. */
  #drop() {
    this.#overlay?.dispose();
    this.#overlay = null;
  }

  #adopt(event: InjectEvent<VM>) {
    this.#vm = this.#last = event.instance!;
    this.#release = event.release;
    const count = connections.get(this.#vm) ?? 0;
    connections.set(this.#vm, count + 1);
    if (count === 0) {
      const lifetime = new AbortController();
      lifetimes.set(this.#vm, lifetime);
      (this.#vm as Partial<OnConnect>).connected?.(lifetime.signal);
    }
  }

  /** The answer is a promise: draw the loading content, and set up when it resolves. */
  #wait(event: InjectEvent<VM>) {
    const load = ++this.#load;
    this.#phase.state = "loading";
    const settled = event.pending!.then(
      (instance) => {
        if (load !== this.#load) return event.release?.(); // disconnected meanwhile: let go of it
        this.#kept = null;
        event.instance = instance;
        withCurrentElement(this, () =>
          untracked(() => {
            this.#adopt(event);
            this.#phase.state = "ready";
            try {
              this.replayEarly();
            } catch (error) {
              // A setter that throws is reported as on connect, and the views waiting for this one still set up.
              reportError(error, this);
            }
          }),
        );
        this.releaseWaiters();
      },
      (error) => {
        if (load !== this.#load) return;
        // The markup can no longer be made live: the error content takes its place.
        if (this.#kept) this.renderRoot.replaceChildren();
        this.#kept = null;
        this.#phase.error = error;
        this.#phase.state = "error";
        this.dropWaiters();
        reportError(error, this);
      },
    );
    // The server render waits for it, then for the renders it caused.
    if (SERVER_RENDER) this.dispatchEvent(new PendingTaskEvent(settled.then(() => flushRenders())));
  }

  /** `method` of this view, or of the nearest view above that has it (through shadow roots too). */
  #cascade(method: "renderLoading" | "renderError", ...args: unknown[]): Template {
    for (let n: Node | null = this; n; n = n.parentNode ?? (n as ShadowRoot).host ?? null) {
      const fn = (n as Partial<Record<typeof method, (...a: unknown[]) => Template>>)[method];
      if (n instanceof ViewElement && fn) return fn.call(n, ...args, this);
    }
    return NOTHING;
  }

  protected teardown() {
    const vm = this.#vm;
    if (vm) {
      // Counted as it connected (setup()).
      const count = connections.get(vm)! - 1;
      connections.set(vm, count);
      if (count === 0) {
        abortLifetime(lifetimes.get(vm), this);
        lifetimes.delete(vm);
        (vm as Partial<OnDisconnect>).disconnected?.();
      }
    }
    this.#release?.();
    this.#vm = null;
    this.#load++;
    this.#kept = null;
    this.#phase.state = "ready";
    this.#phase.error = undefined;
    const overlay = this.#overlay;
    this.#overlay = null;
    void overlay?.dispose();
  }

  protected renderTemplate(): Template {
    if (this.#phase.state === "loading") {
      // Hydrating: the server's markup stays as it is until the model is there to make it live.
      const root = this.renderRoot;
      if (!renderedRange(root) && serverDrawn(root)) return (this.#kept = KEEP);
      return this.#cascade("renderLoading");
    }
    if (this.#phase.state === "error") return this.#cascade("renderError", this.#phase.error);
    return this.render(this.#vm!, this[PROPS] as P & RestProps);
  }

  /** Called after each render has committed, with the ViewModel and props
   * `render` was handed (see `BaseElement.rendered`). */
  protected rendered?(vm: VM, props: P): void;

  /** Called once the ViewModel is there and the first render has committed (see `BaseElement.connected`).
   * `props` is the live props object: read in a `watch`, a change to a prop is seen. */
  protected connected?(vm: VM, props: P, signal: AbortSignal): void;

  protected renderedArgs(): unknown[] | null {
    return this.#vm ? [this.#vm, this[PROPS]] : null;
  }
}

/** A component that renders only its props, like a native control. */
export abstract class UIElement<P extends object = {}, E extends EventMap = {}> extends BaseElement<E> {
  /** Type-only: lets TypeScript infer P and E from a UI element class. */
  declare readonly "~types"?: { props: P; events: E };

  abstract render(props: P & RestProps): Template;

  /** The element's props as they are now, live and tracked like the `props` of `connected`: for a method of the
   * element (an event handler passed by path) that needs them. */
  protected get props(): Readonly<P & RestProps> {
    return this[PROPS] as P & RestProps;
  }

  protected setup() {
    void this.renderRoot;
  }

  protected teardown() {}

  protected renderTemplate(): Template {
    return this.render(this[PROPS] as P & RestProps);
  }

  /** Called after each render has committed, with the props `render` was
   * handed (see `BaseElement.rendered`). */
  protected rendered?(props: P): void;

  /** Called once the first render has committed (see `BaseElement.connected`). `props` is the live props object. */
  protected connected?(props: P, signal: AbortSignal): void;

  protected renderedArgs(): unknown[] {
    return [this[PROPS]];
  }
}

export interface OnConnect {
  /** The first view using this ViewModel connected. `signal` aborts as `disconnected()` is called (the last one
   * disconnected): what is given it needs no stopping in `disconnected()`. */
  connected(signal: AbortSignal): void;
}

export interface OnDisconnect {
  disconnected(): void;
}

export type ViewElementClass<VM extends object = object, P extends object = {}> = abstract new () => ViewElement<VM, P, any>;
export type UIElementClass<P extends object = {}> = abstract new () => UIElement<P, any>;
export type ComponentClass = ViewElementClass<any, any> | UIElementClass<any>;
