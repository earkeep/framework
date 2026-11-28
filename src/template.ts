/**
 * Templates: lit-html syntax with our own renderer. Dynamic child content sits between
 * `<!--[-->` and `<!--]-->` comment markers, which also lets a render adopt server-rendered DOM.
 */

export interface Template {
  readonly __template: unique symbol;
}

const MARKER = "__ek__";
const ATTR_SUFFIX = "$ek$";
const START = "[";
const END = "]";

export class TemplateResult {
  constructor(
    readonly strings: TemplateStringsArray,
    readonly values: readonly unknown[],
  ) {}
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): Template {
  return new TemplateResult(strings, values) as unknown as Template;
}

export function css(strings: TemplateStringsArray, ...values: unknown[]): CSSStyleSheet {
  const text = strings.reduce((out, s, i) => out + s + (i < values.length ? String(values[i]) : ""), "");
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  return sheet;
}

// Helpers.

export class RepeatResult {
  constructor(
    readonly keys: PropertyKey[],
    readonly templates: unknown[],
  ) {}
}

export function repeat<T>(
  items: Iterable<T>,
  key: (item: T) => PropertyKey,
  render: (item: T, index: number) => Template,
): Template {
  const keys: PropertyKey[] = [];
  const templates: unknown[] = [];
  let index = 0;
  for (const item of items) {
    keys.push(key(item));
    templates.push(render(item, index++));
  }
  return new RepeatResult(keys, templates) as unknown as Template;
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

type ValueKind = "child" | "attr" | "ignored";
type PartSpec =
  | { type: "child"; index: number }
  | { type: "attr"; index: number; name: string; statics: string[] };

interface Prepared {
  template: HTMLTemplateElement;
  specs: PartSpec[];
  /** For each spec, how many values it takes. */
  counts: number[];
  /** Indices of values that are not bound to anything (inside comments). */
  ignored: Set<number>;
}

const prepared = new WeakMap<TemplateStringsArray, Prepared>();

const enum S {
  Text,
  Comment,
  TagName,
  Tag,
  AfterEq,
  Quoted,
  Unquoted,
}

function prepare(strings: TemplateStringsArray): Prepared {
  let p = prepared.get(strings);
  if (p) return p;

  let out = "";
  let state = S.Text;
  let attrName = "";
  let nameEnd = -1;
  let quote = "";
  let bound = false;
  const names: string[] = [];
  const kinds: ValueKind[] = [];

  const bindAttr = () => {
    if (!bound) {
      out = out.slice(0, nameEnd) + ATTR_SUFFIX + out.slice(nameEnd);
      names.push(attrName);
      bound = true;
    }
    out += MARKER;
    kinds.push("attr");
  };

  for (let i = 0; i < strings.length; i++) {
    const s = strings[i];
    for (let j = 0; j < s.length; j++) {
      const c = s[j];
      out += c;
      switch (state) {
        case S.Text:
          if (c === "<") {
            if (s.startsWith("!--", j + 1)) state = S.Comment;
            else if (/[a-zA-Z/]/.test(s[j + 1] ?? "")) state = S.TagName;
          }
          break;
        case S.Comment:
          if (out.endsWith("-->")) state = S.Text;
          break;
        case S.TagName:
          if (c === ">") state = S.Text;
          else if (/\s/.test(c)) {
            state = S.Tag;
            attrName = "";
          }
          break;
        case S.Tag:
          if (c === ">") state = S.Text;
          else if (/\s/.test(c) || c === "/") attrName = "";
          else if (c === "=") state = S.AfterEq;
          else {
            attrName += c;
            nameEnd = out.length;
          }
          break;
        case S.AfterEq:
          if (c === '"' || c === "'") {
            quote = c;
            state = S.Quoted;
            bound = false;
          } else if (c === ">") state = S.Text;
          else if (!/\s/.test(c)) {
            state = S.Unquoted;
            bound = false;
          }
          break;
        case S.Quoted:
          if (c === quote) {
            state = S.Tag;
            attrName = "";
          }
          break;
        case S.Unquoted:
          if (/\s/.test(c)) {
            state = S.Tag;
            attrName = "";
          } else if (c === ">") state = S.Text;
          break;
      }
    }
    if (i === strings.length - 1) break;
    switch (state) {
      case S.Text:
        out += `<!--${START}--><!--${END}-->`;
        kinds.push("child");
        break;
      case S.Comment:
        kinds.push("ignored");
        break;
      case S.AfterEq:
        bound = false;
        bindAttr();
        state = S.Unquoted;
        break;
      case S.Quoted:
      case S.Unquoted:
        bindAttr();
        break;
      default:
        throw new Error(`Bindings in element position are not supported: ${strings.join("${…}")}`);
    }
  }

  const template = document.createElement("template");
  template.innerHTML = out;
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
    } else if ((node as Comment).data === START) {
      specs.push({ type: "child", index });
    }
  });
  const ignored = new Set<number>();
  kinds.forEach((k, i) => k === "ignored" && ignored.add(i));
  const counts = specs.map((s) => (s.type === "attr" ? s.statics.length - 1 : 1));
  p = { template, specs, counts, ignored };
  prepared.set(strings, p);
  return p;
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
}

const LIVE = new Set(["value", "checked", "selected"]);

class AttrPart implements Part {
  private last: unknown[] | undefined;
  private listener: ((e: Event) => void) | null = null;
  private handler: unknown;
  private kind: "attr" | "prop" | "bool" | "event" | "ref";
  private key: string;

  constructor(
    private el: Element,
    name: string,
    private statics: string[],
    private options: RenderOptions,
  ) {
    const prefix = name[0];
    if (prefix === ".") (this.kind = "prop"), (this.key = name.slice(1));
    else if (prefix === "?") (this.kind = "bool"), (this.key = name.slice(1));
    else if (prefix === "@") (this.kind = "event"), (this.key = name.slice(1));
    else if (name === "ref") (this.kind = "ref"), (this.key = name);
    else (this.kind = "attr"), (this.key = name);
  }

  set(values: unknown[]) {
    const value = values[0];
    switch (this.kind) {
      case "attr": {
        if (this.statics.length === 2 && this.statics[0] === "" && this.statics[1] === "") {
          if (value === null || value === undefined) this.el.removeAttribute(this.key);
          else this.el.setAttribute(this.key, String(value));
        } else {
          const text = this.statics.reduce((out, s, i) => out + s + (i < values.length ? String(values[i] ?? "") : ""), "");
          this.el.setAttribute(this.key, text);
        }
        break;
      }
      case "prop": {
        const target = this.el as unknown as Record<string, unknown>;
        if (LIVE.has(this.key)) {
          if (target[this.key] !== value) target[this.key] = value;
        } else if (!this.last || !Object.is(this.last[0], value)) {
          target[this.key] = value;
        }
        break;
      }
      case "bool":
        this.el.toggleAttribute(this.key, !!value);
        break;
      case "event":
        this.handler = value;
        if (!this.listener && value) {
          this.listener = (e: Event) => {
            const h = this.handler as ((e: Event) => void) | { handleEvent(e: Event): void } | null;
            if (typeof h === "function") h.call(this.options.host, e);
            else h?.handleEvent(e);
          };
          this.el.addEventListener(this.key, this.listener);
        }
        break;
      case "ref": {
        const previous = this.last?.[0];
        if (previous !== value) {
          setRef(previous, null);
          setRef(value, this.el);
        }
        break;
      }
    }
    this.last = values;
  }

  dispose() {
    if (this.kind === "ref") setRef(this.last?.[0], null);
  }
}

function setRef(ref: unknown, el: Element | null) {
  if (typeof ref === "function") ref(el);
  else if (ref && typeof ref === "object" && "value" in ref) (ref as { value: Element | null }).value = el;
}

class TemplateInstance {
  parts: (Part | AttrPart)[] = [];

  constructor(
    readonly prepared: Prepared,
    private options: RenderOptions,
  ) {}

  /** Clone the template; returns the fragment to insert. */
  create(): DocumentFragment {
    const fragment = document.importNode(this.prepared.template.content, true);
    this.bind(fragment);
    return fragment;
  }

  /** Create parts for `nodes`, the clone of the template or the live DOM it was rendered to. */
  bind(root: Node, nodes?: Node[]) {
    const list: Node[] = nodes ?? [];
    if (!nodes) walk(root, (n) => list.push(n));
    for (const spec of this.prepared.specs) {
      const node = list[spec.index];
      if (spec.type === "child") {
        // The walker visits a part's end marker right after its start marker.
        this.parts.push(new ChildPart(node as Comment, list[spec.index + 1] as Comment, this.options));
      } else {
        this.parts.push(new AttrPart(node as Element, spec.name, spec.statics, this.options));
      }
    }
  }

  update(values: readonly unknown[]) {
    let v = 0;
    const { counts, ignored } = this.prepared;
    for (let i = 0; i < this.parts.length; i++) {
      while (ignored.has(v)) v++;
      const part = this.parts[i];
      if (part instanceof AttrPart) {
        part.set(values.slice(v, v + counts[i]));
        v += counts[i];
      } else {
        part.set(values[v++]);
      }
    }
  }

  dispose() {
    for (const part of this.parts) part.dispose();
  }
}

type Content =
  | { kind: "empty" }
  | { kind: "text"; node: Text }
  | { kind: "template"; instance: TemplateInstance }
  | { kind: "list"; parts: ChildPart[] }
  | { kind: "keyed"; keys: PropertyKey[]; parts: ChildPart[] }
  | { kind: "html"; markup: string }
  | { kind: "node"; node: Node };

class ChildPart implements Part {
  content: Content = { kind: "empty" };
  /** Set while hydrating: the next set() adopts the DOM between the markers. */
  hydrating = false;

  constructor(
    readonly start: Comment,
    readonly end: Comment,
    private options: RenderOptions,
  ) {}

  set(value: unknown) {
    if (this.hydrating) {
      this.hydrating = false;
      try {
        if (this.hydrate(value)) return;
      } catch (e) {
        if (!(e instanceof Mismatch)) throw e;
        warnMismatch(this.start, e.message);
      }
      this.clear();
    }
    if (value === null || value === undefined || value === false) {
      if (this.content.kind !== "empty") this.clear();
    } else if (value instanceof TemplateResult) {
      const p = prepare(value.strings);
      if (this.content.kind === "template" && this.content.instance.prepared === p) {
        this.content.instance.update(value.values);
      } else {
        this.clear();
        const instance = new TemplateInstance(p, this.options);
        const fragment = instance.create();
        instance.update(value.values);
        this.insert(fragment);
        this.content = { kind: "template", instance };
      }
    } else if (value instanceof RepeatResult) {
      this.setKeyed(value);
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
      const text = String(value);
      if (this.content.kind === "text") {
        if (this.content.node.data !== text) this.content.node.data = text;
      } else {
        this.clear();
        const node = document.createTextNode(text);
        this.insert(node);
        this.content = { kind: "text", node };
      }
    }
  }

  private insert(node: Node) {
    this.end.parentNode!.insertBefore(node, this.end);
  }

  private newChild(before: Node): ChildPart {
    const start = document.createComment(START);
    const end = document.createComment(END);
    before.parentNode!.insertBefore(start, before);
    before.parentNode!.insertBefore(end, before);
    return new ChildPart(start, end, this.options);
  }

  private setList(items: unknown[]) {
    if (this.content.kind !== "list") {
      this.clear();
      this.content = { kind: "list", parts: [] };
    }
    const parts = this.content.parts;
    items.forEach((item, i) => {
      if (!parts[i]) parts[i] = this.newChild(this.end);
      parts[i].set(item);
    });
    while (parts.length > items.length) parts.pop()!.remove();
  }

  private setKeyed(result: RepeatResult) {
    const seen = new Set<PropertyKey>();
    for (const key of result.keys) {
      if (seen.has(key)) throw new Error(`repeat(): duplicate key ${String(key)}`);
      seen.add(key);
    }
    if (this.content.kind !== "keyed") {
      this.clear();
      this.content = { kind: "keyed", keys: [], parts: [] };
    }
    const old = new Map<PropertyKey, ChildPart>();
    this.content.keys.forEach((k, i) => old.set(k, (this.content as { parts: ChildPart[] }).parts[i]));
    const parts: ChildPart[] = result.keys.map((key, i) => {
      const existing = old.get(key);
      old.delete(key);
      const part = existing ?? this.newChild(this.end);
      part.set(result.templates[i]);
      return part;
    });
    for (const part of old.values()) part.remove();
    // Place the parts in order, moving only those that are out of place.
    let ref: Node = this.end;
    for (let i = parts.length - 1; i >= 0; i--) {
      const part = parts[i];
      if (part.end.nextSibling !== ref) part.moveBefore(ref);
      ref = part.start;
    }
    this.content = { kind: "keyed", keys: result.keys, parts };
  }

  private moveBefore(ref: Node) {
    const parent = ref.parentNode!;
    const nodes: Node[] = [];
    for (let n: Node | null = this.start; n; n = n.nextSibling) {
      nodes.push(n);
      if (n === this.end) break;
    }
    for (const n of nodes) parent.insertBefore(n, ref);
  }

  clear() {
    this.disposeContent();
    let n = this.start.nextSibling;
    while (n && n !== this.end) {
      const next = n.nextSibling;
      n.parentNode!.removeChild(n);
      n = next;
    }
    this.content = { kind: "empty" };
  }

  private disposeContent() {
    const c = this.content;
    if (c.kind === "template") c.instance.dispose();
    else if (c.kind === "list" || c.kind === "keyed") c.parts.forEach((p) => p.dispose());
  }

  /** Remove the markers too. */
  remove() {
    this.clear();
    this.start.remove();
    this.end.remove();
  }

  dispose() {
    this.disposeContent();
  }

  // Hydration: adopt the nodes between the markers. Returns false if there is nothing to adopt.

  private hydrate(value: unknown): boolean {
    const nodes = between(this.start, this.end);
    if (value === null || value === undefined || value === false) {
      if (nodes.length) throw new Mismatch(`expected nothing, found ${describe(nodes[0])}`);
      return true;
    }
    if (value instanceof TemplateResult) {
      const p = prepare(value.strings);
      const instance = new TemplateInstance(p, this.options);
      const live = adopt(p.template.content, nodes, this.end);
      instance.bind(this.start.parentNode!, live);
      for (const part of instance.parts) if (part instanceof ChildPart) part.hydrating = true;
      instance.update(value.values);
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
        parts.forEach((part, i) => part.set(value.templates[i]));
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
      this.content = { kind: "text", node };
      return true;
    }
    if (nodes.length === 0 && text === "") {
      const node = document.createTextNode("");
      this.insert(node);
      this.content = { kind: "text", node };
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
function adopt(template: DocumentFragment, live: Node[], end: Node): Node[] {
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
  void end;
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
  part?.dispose();
}
