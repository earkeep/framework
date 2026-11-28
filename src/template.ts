/**
 * Templates: lit-html syntax with our own renderer. Dynamic child content sits between
 * `<!--[-->` and `<!--]-->` comment markers, which also lets a render adopt server-rendered DOM.
 */

export interface Template {
  readonly __template: unique symbol;
}

import { ATTR_SUFFIX, END, MARKER, START, scan, type Scanned } from "./scan.ts";
import { itemsOf, pauseTracking, resumeTracking, runTracked, stopObserver, untracked, type Observer } from "./reactivity.ts";
import { flushNow, scheduleFlush } from "./scheduler.ts";
import { isServerRender } from "./ssr.ts";

/** A template the Vite plugin scanned at build time, in place of the static strings. */
export interface CompiledTemplate extends Scanned {
  readonly __compiled: true;
  /** For each value, 1 when the compiler passed it as a thunk to evaluate in the part's own reactive scope. */
  lazy?: readonly number[];
  /** Filled on first use. */
  prepared?: Prepared;
}

export class TemplateResult {
  constructor(
    readonly strings: TemplateStringsArray | CompiledTemplate,
    readonly values: readonly unknown[],
  ) {}
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): Template {
  return new TemplateResult(strings, values) as unknown as Template;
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

export function repeat<T>(
  items: Iterable<T>,
  key: (item: T) => PropertyKey,
  render: (item: T, index: number) => Template,
): Template {
  // Keys now; each item renders later in its own reactive scope (see ChildPart.renderItem).
  const list = itemsOf(items);
  const keys = new Array<PropertyKey>(list.length);
  // Keys are read untracked: they identify items and are expected not to change.
  untracked(() => {
    for (let i = 0; i < list.length; i++) keys[i] = key(list[i]);
  });
  return new RepeatResult(keys, list, render) as unknown as Template;
}

export function choose<K extends PropertyKey>(
  value: K,
  cases: Partial<Record<K, () => Template>>,
  fallback?: () => Template,
): Template {
  const render = cases[value] ?? fallback;
  return (render ? render() : null) as unknown as Template;
}

export function classMap(classes: Record<string, unknown>): string {
  return Object.keys(classes).filter((k) => classes[k]).join(" ");
}

export function styleMap(styles: Record<string, string | number | null | undefined>): string {
  return Object.entries(styles)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${k.startsWith("--") ? k : k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${v}`)
    .join(";");
}

export class UnsafeHTMLResult {
  constructor(readonly markup: string) {}
}

export function unsafeHTML(markup: string): Template {
  return new UnsafeHTMLResult(markup) as unknown as Template;
}

export interface Ref<E extends Element = Element> {
  readonly value: E | null;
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
  | { type: "child"; index: number; sole?: boolean }
  | { type: "attr"; index: number; name: string; statics: string[] };

interface Prepared {
  template: HTMLTemplateElement;
  specs: PartSpec[];
  /** For each spec, how many values it takes. */
  counts: number[];
  /** Indices of values that are not bound to anything (inside comments). */
  ignored: Set<number>;
  /** For each spec, the index of its first value. */
  offsets: number[];
  /** What create() clones: the template with an empty text node in every child part, ready for text. */
  clone: DocumentFragment;
  /** The only child of `clone`, when it is an element. */
  single: Element | null;
  /** For each spec, child indexes from the root (`single` or `clone`) to its node. */
  paths: number[][];
}

const prepared = new WeakMap<object, Prepared>();

/** Called by code the Vite plugin generates for an `html` template. */
export function compiled(html: string, names: string[], kinds: Scanned["kinds"], lazy?: number[]): CompiledTemplate {
  return { html, names, kinds, lazy, __compiled: true };
}

const lazyOf = (result: TemplateResult) => (result.strings as CompiledTemplate).lazy;

/** Development builds check more; Vite replaces this with false in production. */
// @ts-ignore: import.meta.env is Vite's; outside Vite it is undefined and checks stay on.
const DEV: boolean = import.meta.env?.DEV !== false;

/** Called by code the Vite plugin generates in place of an `html` tagged template. */
export function htmlCompiled(template: CompiledTemplate, values: unknown[]): Template {
  return new TemplateResult(template, values) as unknown as Template;
}

/** Compiled templates by content: after a hot update, unchanged templates keep their DOM. */
const byContent = new Map<string, Prepared>();

function prepare(key: TemplateStringsArray | CompiledTemplate): Prepared {
  if ((key as CompiledTemplate).prepared) return (key as CompiledTemplate).prepared!;
  let p = prepared.get(key);
  if (p) return p;
  if ("__compiled" in key) {
    const content = `${key.html}\0${key.names.join(",")}\0${key.kinds.join(",")}`;
    p = byContent.get(content);
    if (!p) byContent.set(content, (p = prepareNew(key)));
    key.prepared = p;
    return p;
  }
  p = prepareNew(key);
  prepared.set(key, p);
  return p;
}

function prepareNew(key: TemplateStringsArray | CompiledTemplate): Prepared {
  const { html: out, names, kinds } = "__compiled" in key ? key : scan(key);

  const template = document.createElement("template");
  template.innerHTML = out;
  condenseWhitespace(template.content);
  // A part that is all an element holds (`<td>${x}</td>`) needs no markers: the element bounds it.
  const sole = new Set<Element>();
  const markers: Comment[] = [];
  walk(template.content, (node) => {
    if (node.nodeType === 8 && (node as Comment).data === START) markers.push(node as Comment);
  });
  for (const start of markers) {
    const parent = start.parentNode;
    const end = start.nextSibling;
    if (parent && parent.nodeType === 1 && parent.childNodes.length === 2 && end?.nodeType === 8 && (end as Comment).data === END) {
      start.remove();
      end.remove();
      sole.add(parent as Element);
    }
  }
  const specs: PartSpec[] = [];
  let nameIndex = 0;
  walk(template.content, (node, index) => {
    if (node.nodeType === 1) {
      const el = node as Element;
      for (const attr of [...el.attributes]) {
        if (!attr.name.endsWith(ATTR_SUFFIX.toLowerCase())) continue;
        el.removeAttribute(attr.name);
        specs.push({ type: "attr", index, name: names[nameIndex++], statics: attr.value.split(MARKER) });
      }
      // Its content comes after its attributes, in value order too.
      if (sole.has(el)) specs.push({ type: "child", index, sole: true });
    } else if ((node as Comment).data === START) {
      specs.push({ type: "child", index });
    }
  });
  const ignored = new Set<number>();
  kinds.forEach((k, i) => k === "ignored" && ignored.add(i));
  const counts = specs.map((s) => (s.type === "attr" ? s.statics.length - 1 : 1));
  const offsets: number[] = [];
  let v = 0;
  for (let i = 0; i < specs.length; i++) {
    while (ignored.has(v)) v++;
    offsets.push(v);
    v += counts[i];
  }
  // Owned by the page's document, so instances are plain clones, with no adoption from the template's document.
  const clone = document.importNode(template.content, true);
  const nodes: Node[] = [];
  walk(clone, (n) => nodes.push(n));
  for (const spec of specs) {
    if (spec.type !== "child") continue;
    // A part that fills its element gets its text from textContent instead (see setText).
    if (!spec.sole) nodes[spec.index].parentNode!.insertBefore(document.createTextNode(""), nodes[spec.index].nextSibling);
  }
  // A template with one root element is cloned as that element; paths then start below it.
  const single = clone.childNodes.length === 1 && clone.firstChild!.nodeType === 1 ? (clone.firstChild as Element) : null;
  const root: Node = single ?? clone;
  const paths = specs.map((spec) => {
    const path: number[] = [];
    for (let n: Node = nodes[spec.index]; n !== root; n = n.parentNode!) {
      let i = 0;
      for (let c = n.previousSibling; c; c = c.previousSibling) i++;
      path.unshift(i);
    }
    return path;
  });
  return { template, specs, counts, ignored, offsets, clone, single, paths };
}

/** Visit elements and comments in document order, with a running index. */
function walk(root: Node, visit: (node: Node, index: number) => void) {
  const walker = document.createTreeWalker(root, 0x1 | 0x80);
  let index = 0;
  let node: Node | null;
  while ((node = walker.nextNode())) visit(node, index++);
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
const DELEGATED = new Set(["click", "dblclick", "auxclick", "contextmenu", "input", "change", "submit", "keydown", "keyup", "pointerdown", "pointerup", "mousedown", "mouseup", "focusin", "focusout"]);
const HANDLERS = Symbol("earkeep.handlers");
/** What delegated dispatch calls on an element's binding. */
interface EventHandlerPart {
  handle(event: Event): void;
}
const delegatedRoots = new WeakMap<Node, Set<string>>();

function delegate(root: Node, type: string) {
  let types = delegatedRoots.get(root);
  if (!types) delegatedRoots.set(root, (types = new Set()));
  if (types.has(type)) return;
  types.add(type);
  root.addEventListener(type, dispatchDelegated);
  // An event dispatched without bubbling (new Event("input")) reaches the root only while capturing.
  root.addEventListener(type, dispatchToTarget, true);
}

function dispatchToTarget(this: Node, event: Event) {
  if (event.bubbles) return;
  const target = event.composedPath()[0] as Node & { [HANDLERS]?: Record<string, EventHandlerPart> };
  const part = target?.[HANDLERS]?.[event.type];
  if (!part || target.getRootNode() !== this) return;
  try {
    Object.defineProperty(event, "currentTarget", { configurable: true, value: target });
    part.handle(event);
  } finally {
    delete (event as { currentTarget?: unknown }).currentTarget;
    flushNow();
  }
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
  try {
    for (let i = start; i < end; i++) {
      const node = path[i] as Node & { [HANDLERS]?: Record<string, EventHandlerPart> };
      const part = node[HANDLERS]?.[event.type];
      if (!part) continue;
      Object.defineProperty(event, "currentTarget", { configurable: true, value: node });
      part.handle(event);
      if (event.cancelBubble) break;
    }
  } finally {
    delete (event as { currentTarget?: unknown }).currentTarget;
    flushNow();
  }
}

const LIVE = new Set(["value", "checked", "selected"]);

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
  private kind: "attr" | "prop" | "bool" | "ref";
  private key: string;
  /** Number of values: one, or one per gap in an interpolated attribute. */
  readonly count: number;
  private el: Element;
  private statics: string[];
  private options: RenderOptions;

  constructor(el: Element, name: string, statics: string[], options: RenderOptions) {
    this.el = el;
    this.statics = statics;
    this.options = options;
    this.count = statics.length - 1;
    const prefix = name[0];
    if (prefix === ".") (this.kind = "prop"), (this.key = name.slice(1));
    else if (prefix === "?") (this.kind = "bool"), (this.key = name.slice(1));
    else if (name === "ref") (this.kind = "ref"), (this.key = name);
    else (this.kind = "attr"), (this.key = name);
  }

  /** Set from values[offset], or values[offset..offset+count) for an interpolated attribute. */
  set(values: readonly unknown[], offset: number) {
    if (this.count === 1 || this.kind !== "attr") return this.setOne(values[offset]);
    let next = this.statics[0];
    for (let i = 0; i < this.count; i++) next += String(values[offset + i] ?? "") + this.statics[i + 1];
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
        if (before === "" && after === "") this.setAttr(value === null || value === undefined ? null : String(value));
        else this.setAttr(before + String(value ?? "") + after);
        return;
      }
      case "prop": {
        const target = this.el as unknown as Record<string, unknown>;
        if (LIVE.has(this.key)) {
          if (target[this.key] !== value) target[this.key] = value;
        } else if (!Object.is(this.last, value)) {
          target[this.key] = value;
        }
        this.last = value;
        return;
      }
      case "bool": {
        const on = !!value;
        if (on === this.last) return;
        this.last = on;
        this.el.toggleAttribute(this.key, on);
        return;
      }
      case "ref": {
        const previous = this.last === UNSET ? undefined : this.last;
        if (previous !== value) {
          setRef(previous, null);
          setRef(value, this.el);
        }
        this.last = value;
        return;
      }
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
    scheduleFlush(this);
  }

  flush() {
    if (this.dirty && this.src) this.refresh();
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

  resolveOne(): unknown {
    const v = this.src![this.srcOffset];
    return this.srcLazy![this.srcOffset] ? (v as () => unknown)() : v;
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

  dispose() {
    this.unbind();
    if (this.kind === "ref" && this.last !== UNSET) setRef(this.last, null);
  }
}

function resolveAttr(part: AttrPart): unknown[] {
  return part.resolve();
}

function resolveOne(part: AttrPart): unknown {
  return part.resolveOne();
}

/**
 * An @event binding. Lighter than an attribute part: it only holds the handler. A thunk the compiler made
 * (`@click=${vm.onClick}`) is evaluated when the event fires, so it needs no reactive scope.
 */
class EventPart {
  private handler: unknown = null;
  private lazy = false;
  private listening = false;
  private el: Element;
  private key: string;
  private options: RenderOptions;

  constructor(el: Element, key: string, options: RenderOptions) {
    this.el = el;
    this.key = key;
    this.options = options;
  }

  set(value: unknown, lazy: boolean) {
    this.handler = value;
    this.lazy = lazy;
    if (this.listening || !value) return;
    this.listening = true;
    const delegateTo = this.options.delegate;
    if (delegateTo && DELEGATED.has(this.key)) {
      const el = this.el as Element & { [HANDLERS]?: Record<string, EventHandlerPart> };
      (el[HANDLERS] ??= {})[this.key] = this;
      // Registered once per root and type; the options remember it for the parts that share them.
      const done = (this.options.delegated ??= new Set());
      if (!done.has(this.key)) {
        done.add(this.key);
        delegate(delegateTo, this.key);
      }
      return;
    }
    this.el.addEventListener(this.key, (e: Event) => {
      try {
        this.handle(e);
      } finally {
        flushNow();
      }
    });
  }

  /** Call the handler: a function (with the host as `this`) or an object with handleEvent(). */
  handle(e: Event) {
    const h = (this.lazy ? untracked(this.handler as () => unknown) : this.handler) as ((e: Event) => void) | { handleEvent(e: Event): void } | null;
    if (typeof h === "function") h.call(this.options.host, e);
    else h?.handleEvent(e);
  }

  dispose() {
    // The listener stays: a disposed part's DOM is being removed, and the handler is dropped.
    this.handler = null;
  }
}

function setRef(ref: unknown, el: Element | null) {
  if (typeof ref === "function") ref(el);
  else if (ref && typeof ref === "object" && "value" in ref) (ref as { value: Element | null }).value = el;
}

function newAttrPart(el: Element, name: string, statics: string[], options: RenderOptions): AttrPart | EventPart {
  if (name[0] === "@") return new EventPart(el, name.slice(1), options);
  return new AttrPart(el, name, statics, options);
}

/** Scratch space for TemplateInstance.create(); instances are created one at a time. */
const walkStack: Node[] = [];
const EMPTY_PATH: number[] = [];

class TemplateInstance {
  parts: (ChildPart | AttrPart | EventPart)[] = [];

  constructor(
    readonly prepared: Prepared,
    private options: RenderOptions,
  ) {}

  /** Clone the template; returns the node to insert (the root element, or a fragment). */
  create(): Node {
    const { specs, paths, single, clone } = this.prepared;
    const root = (single ?? clone).cloneNode(true);
    // Walk to each part's node, continuing from the previous part's path.
    const stack = walkStack;
    stack[0] = root;
    let previous: number[] = EMPTY_PATH;
    const parts: (ChildPart | AttrPart | EventPart)[] = (this.parts = new Array(specs.length));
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
          const text = node.nextSibling as Text;
          part = new ChildPart(node as Comment, text.nextSibling as Comment, this.options);
          part.content = TEXT;
          part.textNode = text;
        }
        parts[i] = part;
      }
      else parts[i] = newAttrPart(node as Element, spec.name, spec.statics, this.options);
    }
    return root;
  }

  /** Create parts for `list`, the live DOM nodes the template was rendered to, in walk order. */
  bind(list: Node[]) {
    for (const spec of this.prepared.specs) {
      const node = list[spec.index];
      if (spec.type === "child") {
        if (spec.sole) this.parts.push(new ChildPart(null, null, this.options, node));
        // The walker visits a part's end marker right after its start marker.
        else this.parts.push(new ChildPart(node as Comment, list[spec.index + 1] as Comment, this.options));
      } else {
        this.parts.push(newAttrPart(node as Element, spec.name, spec.statics, this.options));
      }
    }
  }

  update(values: readonly unknown[], lazy?: readonly number[]) {
    const offsets = this.prepared.offsets;
    const parts = this.parts;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const o = offsets[i];
      if (part instanceof EventPart) {
        part.set(values[o], !!lazy?.[o]);
      } else if (part instanceof AttrPart) {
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
    scheduleFlush(this);
  }

  flush() {
    // A thunk that re-ran on its own keeps the items of a list it returns (see setKeyed).
    if (this.dirty && this.source) this.refresh(this.source === evalThunk);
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
    private options: RenderOptions,
    host: Node | null = null,
  ) {
    this.host = host;
  }

  private get parent(): Node {
    return this.host ?? (this.start ?? this.node)!.parentNode!;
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
    if (this.hydrating) {
      this.hydrating = false;
      try {
        if (this.hydrate(value)) return;
      } catch (e) {
        if (!(e instanceof Mismatch)) throw e;
        warnMismatch(this.start ?? this.host!, e.message);
      }
      this.clear();
    }
    if (this.node) {
      // An item bounded by its element: an update of the same template keeps it so.
      if (value instanceof TemplateResult && this.content.kind === "template" && this.content.instance.prepared === prepare(value.strings)) {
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
      t.innerHTML = value.markup;
      this.insert(t.content);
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

  private insert(node: Node) {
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
    const markers = isServerRender();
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

  // Hydration: adopt the nodes between the markers. Returns false if there is nothing to adopt.

  private hydrate(value: unknown): boolean {
    const nodes = this.host ? [...this.host.childNodes] : between(this.start!, this.end!);
    if (value === null || value === undefined || value === false) {
      if (nodes.length) throw new Mismatch(`expected nothing, found ${describe(nodes[0])}`);
      return true;
    }
    if (value instanceof TemplateResult) {
      const p = prepare(value.strings);
      const instance = new TemplateInstance(p, this.options);
      const live = adopt(p.template.content, nodes);
      instance.bind(live);
      for (const part of instance.parts) if (part instanceof ChildPart) part.hydrating = true;
      instance.update(value.values, lazyOf(value));
      this.content = { kind: "template", instance };
      return true;
    }
    if (value instanceof RepeatResult || (typeof value !== "string" && typeof (value as Iterable<unknown>)?.[Symbol.iterator] === "function" && !(value instanceof Node) && !(value instanceof UnsafeHTMLResult))) {
      const groups = childGroups(nodes);
      const parts = groups.map(([s, e]) => {
        const part = new ChildPart(s, e, this.options);
        part.hydrating = true;
        return part;
      });
      if (value instanceof RepeatResult) {
        if (parts.length !== value.keys.length) throw new Mismatch(`expected ${value.keys.length} items, found ${parts.length}`);
        this.content = { kind: "keyed", keys: [], parts: [] };
        parts.forEach((part, i) => part.renderItem(value.render, value.items[i], i));
        this.content = { kind: "keyed", keys: value.keys, parts };
      } else {
        const items = [...(value as Iterable<unknown>)];
        if (parts.length !== items.length) throw new Mismatch(`expected ${items.length} items, found ${parts.length}`);
        parts.forEach((part, i) => part.set(items[i]));
        this.content = { kind: "list", parts };
      }
      return true;
    }
    if (value instanceof UnsafeHTMLResult || value instanceof Node) return false;
    const text = String(value);
    if (nodes.length === 1 && nodes[0].nodeType === 3) {
      const node = nodes[0] as Text;
      if (node.data !== text) {
        warnMismatch(node, `expected text "${text}", found "${node.data}"`);
        node.data = text;
      }
      this.content = TEXT;
      this.textNode = node;
      return true;
    }
    if (nodes.length === 0 && text === "") {
      const node = document.createTextNode("");
      this.insert(node);
      this.content = TEXT;
      this.textNode = node;
      return true;
    }
    throw new Mismatch(`expected text "${text}", found ${nodes.map(describe).join(", ") || "nothing"}`);
  }
}

class Mismatch extends Error {}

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

/** Elements whose whitespace-only text never renders. */
const NO_TEXT = new Set(["table", "thead", "tbody", "tfoot", "tr", "colgroup", "select", "optgroup", "datalist", "head", "html"]);

/**
 * Drop the indentation of a template that cannot render: whitespace-only text with a line break at the
 * start and end of the template, and between the children of table rows, tables and selects. Elsewhere
 * whitespace stays, since between inline elements it renders as a space.
 */
function condenseWhitespace(root: Node) {
  const indentation = (n: Node | null) => n?.nodeType === 3 && (n as Text).data.includes("\n") && !(n as Text).data.trim();
  if (indentation(root.firstChild)) root.removeChild(root.firstChild!);
  if (indentation(root.lastChild)) root.removeChild(root.lastChild!);
  const visit = (parent: Node) => {
    const drop = parent.nodeType === 1 && NO_TEXT.has((parent as Element).localName);
    for (let n = parent.firstChild; n; ) {
      const next = n.nextSibling;
      if (drop && indentation(n)) parent.removeChild(n);
      else if (n.nodeType === 1) visit(n.nodeName === "TEMPLATE" ? (n as HTMLTemplateElement).content : n);
      n = next;
    }
  };
  visit(root);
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
  let depth = 0;
  let start: Comment | null = null;
  for (const n of nodes) {
    if (n.nodeType !== 8) {
      if (depth === 0 && !(n.nodeType === 3 && !(n as Text).data.trim())) throw new Mismatch(`unexpected ${describe(n)} in a list`);
      continue;
    }
    const data = (n as Comment).data;
    if (data === START) {
      if (depth++ === 0) start = n as Comment;
    } else if (data === END) {
      if (--depth === 0) groups.push([start!, n as Comment]);
    }
  }
  return groups;
}

/**
 * Match the template's nodes against live nodes, in the order the template's walker visits them.
 * Child parts in the live DOM contain rendered content, which is skipped over.
 */
function adopt(template: DocumentFragment, live: Node[]): Node[] {
  const out: Node[] = [];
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
          ti++; // the template's end marker
          li = j + 1;
          continue;
        }
        out.push(l);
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
      if (t.childNodes.length) matchChildren([...t.childNodes], [...l.childNodes]);
      li++;
    }
    if (li < liveNodes.length) throw new Mismatch(`unexpected ${describe(liveNodes[li])}`);
  };
  matchChildren([...template.childNodes], live);

  return out;
}

// Rendering into a container.

const roots = new WeakMap<Node, ChildPart>();

/**
 * Render `value` into `container`. The first render adopts server-rendered children
 * (marked with comment markers) instead of creating new nodes.
 */
export function render(value: unknown, container: Element | ShadowRoot | DocumentFragment, options: RenderOptions) {
  let part = roots.get(container);
  if (!part) {
    const first = container.firstChild;
    const last = container.lastChild;
    if (first && last && first !== last && first.nodeType === 8 && (first as Comment).data === START && last.nodeType === 8 && (last as Comment).data === END) {
      part = new ChildPart(first as Comment, last as Comment, options);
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
}

/** Dispose refs of what was rendered into `container`. */
export function unrender(container: Node) {
  const part = roots.get(container);
  if (!part) return;
  roots.delete(container);
  // Stop every binding and remove what was rendered; rendering again starts fresh.
  part.remove();
}
