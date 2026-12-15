/**
 * The server DOM's tree: nodes, elements, documents, shadow roots, and custom elements with the browser's
 * lifecycle (synchronous construction, upgrades, connected and disconnected callbacks, observed attributes).
 *
 * Nothing here is global: each document is its own tree, and a document knows how to run code in the request
 * it belongs to (`Document[RUN]`), so a definition that arrives while several requests render upgrades each
 * request's elements in that request.
 */
import { EventTargetImpl, PARENT, RETARGET } from "./events.ts";
import { CSSStyleDeclaration, type CSSStyleSheet } from "./css.ts";
import { RUN } from "../../server_protocol.ts";
import { matches as matchSelector } from "./selectors.ts";
import { parseFragment, serializeChildren, serializeElement } from "./html.ts";

export const HTML_NS = "http://www.w3.org/1999/xhtml";
export const SVG_NS = "http://www.w3.org/2000/svg";

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;
const DOCUMENT_NODE = 9;
const DOCUMENT_FRAGMENT_NODE = 11;

const fail = (message: string, name: string): never => {
  throw new DOMException(message, name);
};

/** What custom element callbacks and listeners throw goes to the window, as in a browser. Set by the window. */
export const errors: { report(error: unknown, node: Node | null): void } = {
  report: (error) => console.error(error),
};

// Internals other classes of this module reach through the static blocks below.
let link: (parent: Node, node: Node, before: Node | null) => void;
let unlink: (node: Node) => void;
let setDocument: (node: Node, doc: Document) => void;
let setState: (el: Element, state: CustomState) => void;

export class Node extends EventTargetImpl {
  static readonly ELEMENT_NODE = ELEMENT_NODE;
  static readonly TEXT_NODE = TEXT_NODE;
  static readonly COMMENT_NODE = COMMENT_NODE;
  static readonly DOCUMENT_NODE = DOCUMENT_NODE;
  static readonly DOCUMENT_FRAGMENT_NODE = DOCUMENT_FRAGMENT_NODE;
  static readonly DOCUMENT_POSITION_DISCONNECTED = 1;
  static readonly DOCUMENT_POSITION_PRECEDING = 2;
  static readonly DOCUMENT_POSITION_FOLLOWING = 4;
  static readonly DOCUMENT_POSITION_CONTAINS = 8;
  static readonly DOCUMENT_POSITION_CONTAINED_BY = 16;
  static readonly DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC = 32;

  #parent: Node | null = null;
  #prev: Node | null = null;
  #next: Node | null = null;
  #first: Node | null = null;
  #last: Node | null = null;
  #list: Node[] | null = null;
  #doc: Document | null;

  constructor(doc: Document | null) {
    super();
    this.#doc = doc;
  }

  static {
    link = (parent, node, before) => {
      node.#parent = parent;
      node.#next = before;
      node.#prev = before ? before.#prev : parent.#last;
      if (node.#prev) node.#prev.#next = node;
      else parent.#first = node;
      if (before) before.#prev = node;
      else parent.#last = node;
      parent.#list = null;
    };
    unlink = (node) => {
      const parent = node.#parent!;
      if (node.#prev) node.#prev.#next = node.#next;
      else parent.#first = node.#next;
      if (node.#next) node.#next.#prev = node.#prev;
      else parent.#last = node.#prev;
      node.#parent = node.#prev = node.#next = null;
      parent.#list = null;
    };
    setDocument = (node, doc) => {
      for (const n of shadowIncluding(node)) n.#doc = doc;
    };
  }

  get nodeType(): number {
    return 0;
  }

  get nodeName(): string {
    return "";
  }

  get ownerDocument(): Document | null {
    return this.#doc;
  }

  get parentNode(): Node | null {
    return this.#parent;
  }

  get parentElement(): Element | null {
    return this.#parent instanceof Element ? this.#parent : null;
  }

  get firstChild(): Node | null {
    return this.#first;
  }

  get lastChild(): Node | null {
    return this.#last;
  }

  get nextSibling(): Node | null {
    return this.#next;
  }

  get previousSibling(): Node | null {
    return this.#prev;
  }

  /** A snapshot of the children, taken again after they change. */
  get childNodes(): readonly Node[] {
    if (!this.#list) {
      const list: Node[] = [];
      for (let n = this.#first; n; n = n.#next) list.push(n);
      this.#list = list;
    }
    return this.#list;
  }

  hasChildNodes(): boolean {
    return this.#first !== null;
  }

  get nodeValue(): string | null {
    return null;
  }

  get textContent(): string | null {
    let out = "";
    for (const n of descendants(this)) if (n instanceof Text) out += n.data;
    return out;
  }

  set textContent(value: string | null) {
    while (this.#first) this.removeChild(this.#first);
    if (value !== null && value !== "") this.appendChild(nodeDocument(this).createTextNode(String(value)));
  }

  get isConnected(): boolean {
    return this.getRootNode({ composed: true }) instanceof Document;
  }

  getRootNode(options?: { composed?: boolean }): Node {
    let n: Node = this;
    for (;;) {
      if (n.#parent) n = n.#parent;
      else if (options?.composed && n instanceof ShadowRoot) n = n.host;
      else return n;
    }
  }

  contains(other: Node | null): boolean {
    for (let n = other; n; n = n.#parent) if (n === this) return true;
    return false;
  }

  compareDocumentPosition(other: Node): number {
    if (other === this) return 0;
    const mine = ancestry(this);
    const theirs = ancestry(other);
    if (mine[0] !== theirs[0]) return 1 | 32 | (rootOrder(mine[0]) < rootOrder(theirs[0]) ? 4 : 2);
    let i = 0;
    while (i < mine.length && i < theirs.length && mine[i] === theirs[i]) i++;
    if (i === mine.length) return 16 | 4;
    if (i === theirs.length) return 8 | 2;
    for (let n = mine[i].#next; n; n = n.#next) if (n === theirs[i]) return 4;
    return 2;
  }

  insertBefore<T extends Node>(node: T, child: Node | null): T {
    insert(this, node, child);
    return node;
  }

  appendChild<T extends Node>(node: T): T {
    insert(this, node, null);
    return node;
  }

  removeChild<T extends Node>(child: T): T {
    if (child.#parent !== this) fail("The node to be removed is not a child of this node.", "NotFoundError");
    remove(child);
    return child;
  }

  replaceChild<T extends Node>(node: Node, child: T): T {
    if (child.#parent !== this) fail("The node to be replaced is not a child of this node.", "NotFoundError");
    const next = child.#next === node ? node.#next : child.#next;
    remove(child);
    insert(this, node, next);
    return child;
  }

  cloneNode(deep = false): Node {
    return clone(this, nodeDocument(this), deep);
  }

  [PARENT](_event: Event): EventTargetImpl | null {
    return this.#parent;
  }

  /** `target` as this node sees it: from inside a shadow tree it does not contain, its host. */
  [RETARGET](target: EventTargetImpl): EventTargetImpl {
    let t = target;
    for (;;) {
      const root = (t as Node).getRootNode();
      if (!(root instanceof ShadowRoot) || shadowContains(root, this)) return t;
      t = root.host;
    }
  }
}

for (const [k, v] of Object.entries({ ELEMENT_NODE, TEXT_NODE, COMMENT_NODE, DOCUMENT_NODE, DOCUMENT_FRAGMENT_NODE }))
  Object.defineProperty(Node.prototype, k, { value: v });

/** Whether `node` is in the shadow-including subtree of `root`. */
function shadowContains(root: Node, node: Node): boolean {
  for (let n: Node | null = node; n; n = n.parentNode ?? (n instanceof ShadowRoot ? n.host : null)) if (n === root) return true;
  return false;
}

const rootIds = new WeakMap<Node, number>();
let nextRootId = 0;
function rootOrder(root: Node): number {
  let id = rootIds.get(root);
  if (id === undefined) rootIds.set(root, (id = nextRootId++));
  return id;
}

function ancestry(node: Node): Node[] {
  const out: Node[] = [];
  for (let n: Node | null = node; n; n = n.parentNode) out.unshift(n);
  return out;
}

/** The node and everything under it, in tree order. */
export function* descendants(node: Node): Generator<Node> {
  yield node;
  for (let n = node.firstChild; n; n = n.nextSibling) yield* descendants(n);
}

/** Like `descendants`, with each element's shadow tree before its children. */
export function* shadowIncluding(node: Node): Generator<Node> {
  yield node;
  const root = node instanceof Element ? shadowOf(node) : null;
  if (root) yield* shadowIncluding(root);
  for (let n = node.firstChild; n; n = n.nextSibling) yield* shadowIncluding(n);
}

export function nodeDocument(node: Node): Document {
  return node instanceof Document ? node : node.ownerDocument!;
}

const isContainer = (n: Node) => n instanceof Element || n instanceof Document || n instanceof DocumentFragment;

function insert(parent: Node, node: Node, child: Node | null) {
  if (!isContainer(parent)) fail(`A ${parent.nodeName} cannot have children.`, "HierarchyRequestError");
  if (node instanceof Document || shadowContains(node, parent))
    fail("The new child contains the parent, or is a document.", "HierarchyRequestError");
  if (child && child.parentNode !== parent) fail("The node before which to insert is not a child of this node.", "NotFoundError");
  if (parent instanceof Document && node instanceof Text) fail("A document cannot hold text.", "HierarchyRequestError");
  const before = child === node ? node.nextSibling : child;
  const nodes = node instanceof DocumentFragment ? [...node.childNodes] : [node];
  if (node instanceof DocumentFragment) for (const n of nodes) unlink(n);
  else if (node.parentNode) remove(node);
  const doc = nodeDocument(parent);
  for (const n of nodes) {
    link(parent, n, before);
    if (n.ownerDocument !== doc) setDocument(n, doc);
  }
  if (!doc.live || !parent.isConnected) return;
  const reactions: Element[] = [];
  for (const n of nodes) for (const d of shadowIncluding(n)) if (d instanceof Element) reactions.push(d);
  for (const el of reactions) connected(el);
}

function remove(node: Node) {
  const doc = nodeDocument(node);
  const wasConnected = doc.live && node.isConnected;
  unlink(node);
  if (!wasConnected) return;
  for (const d of shadowIncluding(node)) if (d instanceof Element && d.customState === "custom") callback(d, "disconnectedCallback");
}

/** As an element connects: its connectedCallback, or its upgrade when its definition is known. */
function connected(el: Element) {
  if (el.customState === "custom") callback(el, "connectedCallback");
  else if (el.customState === "undefined") {
    const definition = nodeDocument(el).customElements?.definition(el.localName);
    if (definition) upgrade(el, definition);
  }
}

/** Bring a document parsed while it was not live to life: its elements upgrade and connect, in tree order. */
export function connectTree(doc: Document) {
  doc.live = true;
  for (const n of [...shadowIncluding(doc)]) if (n instanceof Element && n.isConnected) connected(n);
}

function callback(el: Element, name: "connectedCallback" | "disconnectedCallback", ...args: unknown[]) {
  const fn = (el as unknown as Record<string, unknown>)[name];
  if (typeof fn !== "function") return;
  try {
    fn.apply(el, args);
  } catch (error) {
    errors.report(error, el);
  }
}

function clone(node: Node, doc: Document, deep: boolean): Node {
  const upgrades: Element[] = [];
  const copy = cloneInto(node, doc, deep, upgrades);
  for (const el of upgrades) {
    const definition = doc.customElements?.definition(el.localName);
    if (definition) upgrade(el, definition);
  }
  return copy;
}

function cloneInto(node: Node, doc: Document, deep: boolean, upgrades: Element[]): Node {
  let copy: Node;
  if (node instanceof Element) {
    const el = createElement(doc, node.localName, node.namespaceURI, false);
    if (el.customState === "undefined" && doc.live) upgrades.push(el);
    for (const a of node.attributes) el.setAttribute(a.name, a.value);
    if (node instanceof HTMLTemplateElement) (el as HTMLTemplateElement).content.appendChild(cloneInto(node.content, doc, true, upgrades));
    copy = el;
  } else if (node instanceof Text) copy = doc.createTextNode(node.data);
  else if (node instanceof Comment) copy = doc.createComment(node.data);
  else if (node instanceof Document) copy = new Document();
  else copy = doc.createDocumentFragment();
  if (deep) for (let n = node.firstChild; n; n = n.nextSibling) copy.appendChild(cloneInto(n, doc, true, upgrades));
  return copy;
}

export abstract class CharacterData extends Node {
  #data: string;

  constructor(doc: Document, data: string) {
    super(doc);
    this.#data = data;
  }

  get data(): string {
    return this.#data;
  }

  set data(value: string) {
    this.#data = String(value);
  }

  get nodeValue(): string {
    return this.#data;
  }

  set nodeValue(value: string) {
    this.data = value;
  }

  get textContent(): string {
    return this.#data;
  }

  set textContent(value: string) {
    this.data = value ?? "";
  }

  get length(): number {
    return this.#data.length;
  }

  remove() {
    this.parentNode?.removeChild(this);
  }

  before(...nodes: (Node | string)[]) {
    childNode(this).before(nodes);
  }

  after(...nodes: (Node | string)[]) {
    childNode(this).after(nodes);
  }

  replaceWith(...nodes: (Node | string)[]) {
    childNode(this).replaceWith(nodes);
  }
}

export class Text extends CharacterData {
  get nodeType() {
    return TEXT_NODE;
  }
  get nodeName() {
    return "#text";
  }
}

export class Comment extends CharacterData {
  get nodeType() {
    return COMMENT_NODE;
  }
  get nodeName() {
    return "#comment";
  }
}

/** before(), after() and replaceWith() of a node with a parent. */
function childNode(node: Node) {
  const nodesOf = (items: (Node | string)[]) => {
    const fragment = nodeDocument(node).createDocumentFragment();
    for (const item of items) fragment.appendChild(typeof item === "string" ? nodeDocument(node).createTextNode(item) : item);
    return fragment;
  };
  /** The first sibling after `node` that is not one of `items`: where they go, as they move. */
  const nextOutside = (items: (Node | string)[]) => {
    let n = node.nextSibling;
    while (n && items.includes(n)) n = n.nextSibling;
    return n;
  };
  const prevOutside = (items: (Node | string)[]) => {
    let n = node.previousSibling;
    while (n && items.includes(n)) n = n.previousSibling;
    return n;
  };
  return {
    before(items: (Node | string)[]) {
      const parent = node.parentNode;
      if (!parent) return;
      const prev = prevOutside(items);
      const fragment = nodesOf(items);
      parent.insertBefore(fragment, prev ? prev.nextSibling : parent.firstChild);
    },
    after(items: (Node | string)[]) {
      const parent = node.parentNode;
      if (!parent) return;
      const next = nextOutside(items);
      parent.insertBefore(nodesOf(items), next);
    },
    replaceWith(items: (Node | string)[]) {
      const parent = node.parentNode;
      if (!parent) return;
      const next = nextOutside(items);
      const fragment = nodesOf(items);
      if (node.parentNode === parent) parent.replaceChild(fragment, node);
      else parent.insertBefore(fragment, next);
    },
  };
}

/** Elements, documents, fragments and shadow roots: what holds children. */
export abstract class ParentNode extends Node {
  get children(): Element[] {
    return this.childNodes.filter((n): n is Element => n instanceof Element);
  }

  get firstElementChild(): Element | null {
    for (let n = this.firstChild; n; n = n.nextSibling) if (n instanceof Element) return n;
    return null;
  }

  get lastElementChild(): Element | null {
    for (let n = this.lastChild; n; n = n.previousSibling) if (n instanceof Element) return n;
    return null;
  }

  get childElementCount(): number {
    return this.children.length;
  }

  append(...nodes: (Node | string)[]) {
    for (const n of nodes) this.appendChild(typeof n === "string" ? nodeDocument(this).createTextNode(n) : n);
  }

  prepend(...nodes: (Node | string)[]) {
    const first = this.firstChild;
    for (const n of nodes) this.insertBefore(typeof n === "string" ? nodeDocument(this).createTextNode(n) : n, first);
  }

  replaceChildren(...nodes: (Node | string)[]) {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.append(...nodes);
  }

  querySelector(selector: string): Element | null {
    for (const n of descendants(this)) if (n !== this && n instanceof Element && n.matches(selector)) return n;
    return null;
  }

  querySelectorAll(selector: string): Element[] {
    const out: Element[] = [];
    for (const n of descendants(this)) if (n !== this && n instanceof Element && n.matches(selector)) out.push(n);
    return out;
  }

  getElementById(id: string): Element | null {
    for (const n of descendants(this)) if (n instanceof Element && n.id === id) return n;
    return null;
  }
}

export class DocumentFragment extends ParentNode {
  get nodeType() {
    return DOCUMENT_FRAGMENT_NODE;
  }
  get nodeName() {
    return "#document-fragment";
  }
}

export class Attr {
  readonly name: string;
  value: string;

  constructor(name: string, value: string) {
    this.name = name;
    this.value = value;
  }

  get localName(): string {
    return this.name;
  }
}

const shadows = new WeakMap<Element, ShadowRoot>();
export const shadowOf = (el: Element): ShadowRoot | null => shadows.get(el) ?? null;

export class ShadowRoot extends DocumentFragment {
  readonly #host: Element;
  readonly #mode: "open" | "closed";
  readonly #delegatesFocus: boolean;
  adoptedStyleSheets: CSSStyleSheet[] = [];

  constructor(host: Element, init: { mode: "open" | "closed"; delegatesFocus?: boolean }) {
    super(host.ownerDocument);
    this.#host = host;
    this.#mode = init.mode;
    this.#delegatesFocus = !!init.delegatesFocus;
  }

  get host(): Element {
    return this.#host;
  }

  get mode() {
    return this.#mode;
  }

  get delegatesFocus() {
    return this.#delegatesFocus;
  }

  get activeElement(): Element | null {
    return null;
  }

  get innerHTML(): string {
    return serializeChildren(this);
  }

  set innerHTML(html: string) {
    replaceWithMarkup(this, html, this.#host);
  }

  [PARENT](event: Event): EventTargetImpl | null {
    return event.composed ? this.#host : null;
  }
}

function replaceWithMarkup(parent: ParentNode, html: string, context: Element) {
  const fragment = parseFragment(String(html), context);
  parent.replaceChildren(fragment);
}

const VALID_NAME = /^[^\s"'>/=\0-\x1f\x7f]+$/;
const VALID_TAG = /^[a-zA-Z][^\s/>\0]*$/;
const CUSTOM_NAME = /^[a-z][^\sA-Z]*-[^\sA-Z]*$/;
const RESERVED = new Set([
  "annotation-xml",
  "color-profile",
  "font-face",
  "font-face-src",
  "font-face-uri",
  "font-face-format",
  "font-face-name",
  "missing-glyph",
]);

export const isCustomName = (name: string) => CUSTOM_NAME.test(name) && !RESERVED.has(name);

const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export type CustomState = "uncustomized" | "undefined" | "custom" | "failed";

/** What `attachInternals()` returns: its shadow root, and no-ops for the form parts. */
class ElementInternals {
  readonly states = new Set<string>();
  readonly form = null;
  readonly labels: Element[] = [];
  readonly #el: Element;
  constructor(el: Element) {
    this.#el = el;
  }
  get shadowRoot(): ShadowRoot | null {
    return shadowOf(this.#el);
  }
  setFormValue() {}
  setValidity() {}
  checkValidity() {
    return true;
  }
  reportValidity() {
    return true;
  }
}

export class Element extends ParentNode {
  readonly #localName: string;
  readonly #ns: string | null;
  #attrs: Attr[] = [];
  #state: CustomState;
  #style: CSSStyleDeclaration | null = null;
  #dataset: Record<string, string | undefined> | null = null;
  #internals = false;

  constructor(doc: Document, localName: string, ns: string | null) {
    super(doc);
    this.#localName = localName;
    this.#ns = ns;
    this.#state = ns === HTML_NS && isCustomName(localName) ? "undefined" : "uncustomized";
  }

  static {
    setState = (el, state) => (el.#state = state);
  }

  get nodeType() {
    return ELEMENT_NODE;
  }

  get nodeName() {
    return this.tagName;
  }

  get localName(): string {
    return this.#localName;
  }

  get tagName(): string {
    return this.#ns === HTML_NS ? this.#localName.toUpperCase() : this.#localName;
  }

  get namespaceURI(): string | null {
    return this.#ns;
  }

  /** Where the element is in its custom element lifecycle. */
  get customState(): CustomState {
    return this.#state;
  }

  get attributes(): readonly Attr[] {
    return this.#attrs;
  }

  #name(name: string): string {
    if (!VALID_NAME.test(name)) fail(`'${name}' is not a valid attribute name.`, "InvalidCharacterError");
    return this.#ns === HTML_NS ? name.toLowerCase() : name;
  }

  getAttribute(name: string): string | null {
    const n = this.#ns === HTML_NS ? name.toLowerCase() : name;
    for (const a of this.#attrs) if (a.name === n) return a.value;
    return null;
  }

  getAttributeNames(): string[] {
    return this.#attrs.map((a) => a.name);
  }

  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }

  hasAttributes(): boolean {
    return this.#attrs.length > 0;
  }

  setAttribute(name: string, value: string): void {
    const n = this.#name(name);
    const v = String(value);
    const attr = this.#attrs.find((a) => a.name === n);
    const old = attr ? attr.value : null;
    if (attr) attr.value = v;
    else this.#attrs.push(new Attr(n, v));
    this.#changed(n, old, v);
  }

  removeAttribute(name: string): void {
    const n = this.#ns === HTML_NS ? name.toLowerCase() : name;
    const i = this.#attrs.findIndex((a) => a.name === n);
    if (i < 0) return;
    const [attr] = this.#attrs.splice(i, 1);
    this.#changed(n, attr.value, null);
  }

  toggleAttribute(name: string, force?: boolean): boolean {
    const has = this.hasAttribute(name);
    const want = force ?? !has;
    if (want && !has) this.setAttribute(name, "");
    else if (!want && has) this.removeAttribute(name);
    return want;
  }

  #changed(name: string, old: string | null, value: string | null) {
    if (this.#state !== "custom") return;
    const definition = nodeDocument(this).customElements?.definitionOf(this);
    if (!definition?.observed.has(name)) return;
    try {
      (this as unknown as { attributeChangedCallback(...a: unknown[]): void }).attributeChangedCallback(name, old, value, null);
    } catch (error) {
      errors.report(error, this);
    }
  }

  get id(): string {
    return this.getAttribute("id") ?? "";
  }

  set id(value: string) {
    this.setAttribute("id", value);
  }

  get className(): string {
    return this.getAttribute("class") ?? "";
  }

  set className(value: string) {
    this.setAttribute("class", value);
  }

  get slot(): string {
    return this.getAttribute("slot") ?? "";
  }

  set slot(value: string) {
    this.setAttribute("slot", value);
  }

  get classList(): DOMTokenList {
    return new DOMTokenList(this);
  }

  get style(): CSSStyleDeclaration {
    return (this.#style ??= new CSSStyleDeclaration(
      () => this.getAttribute("style"),
      (text) => this.setAttribute("style", text),
    ));
  }

  get dataset(): Record<string, string | undefined> {
    return (this.#dataset ??= new Proxy({} as Record<string, string | undefined>, {
      get: (_, key) => (typeof key === "string" ? (this.getAttribute(`data-${kebab(key)}`) ?? undefined) : undefined),
      set: (_, key, value) => (this.setAttribute(`data-${kebab(String(key))}`, value), true),
      deleteProperty: (_, key) => (this.removeAttribute(`data-${kebab(String(key))}`), true),
      has: (_, key) => this.hasAttribute(`data-${kebab(String(key))}`),
      ownKeys: () => this.#attrs.filter((a) => a.name.startsWith("data-")).map((a) => camel(a.name.slice(5))),
      getOwnPropertyDescriptor: (_, key) => {
        const value = this.getAttribute(`data-${kebab(String(key))}`);
        return value === null ? undefined : { value, enumerable: true, configurable: true, writable: true };
      },
    }));
  }

  get children(): Element[] {
    return super.children;
  }

  get nextElementSibling(): Element | null {
    for (let n = this.nextSibling; n; n = n.nextSibling) if (n instanceof Element) return n;
    return null;
  }

  get previousElementSibling(): Element | null {
    for (let n = this.previousSibling; n; n = n.previousSibling) if (n instanceof Element) return n;
    return null;
  }

  get shadowRoot(): ShadowRoot | null {
    const root = shadows.get(this);
    return root?.mode === "open" ? root : null;
  }

  attachShadow(init: { mode: "open" | "closed"; delegatesFocus?: boolean }): ShadowRoot {
    if (shadows.has(this)) fail(`<${this.#localName}> already has a shadow root.`, "NotSupportedError");
    const root = new ShadowRoot(this, init);
    shadows.set(this, root);
    return root;
  }

  attachInternals(): ElementInternals {
    if (this.#internals) fail(`attachInternals() was already called on <${this.#localName}>.`, "NotSupportedError");
    this.#internals = true;
    return new ElementInternals(this);
  }

  get innerHTML(): string {
    return serializeChildren(this);
  }

  set innerHTML(html: string) {
    replaceWithMarkup(this, html, this);
  }

  get outerHTML(): string {
    return serializeElement(this);
  }

  matches(selector: string): boolean {
    return matchSelector(this, selector);
  }

  closest(selector: string): Element | null {
    for (let el: Element | null = this; el; el = el.parentElement) if (el.matches(selector)) return el;
    return null;
  }

  remove() {
    this.parentNode?.removeChild(this);
  }

  before(...nodes: (Node | string)[]) {
    childNode(this).before(nodes);
  }

  after(...nodes: (Node | string)[]) {
    childNode(this).after(nodes);
  }

  replaceWith(...nodes: (Node | string)[]) {
    childNode(this).replaceWith(nodes);
  }

  /** No layout on the server: every box is empty. */
  getBoundingClientRect() {
    return { x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0, toJSON: () => ({}) };
  }

  focus() {}

  blur() {}
}

export class DOMTokenList {
  readonly #el: Element;

  constructor(el: Element) {
    this.#el = el;
  }

  #tokens(): string[] {
    return this.#el.className.split(/\s+/).filter(Boolean);
  }

  get length(): number {
    return this.#tokens().length;
  }

  get value(): string {
    return this.#el.className;
  }

  contains(token: string): boolean {
    return this.#tokens().includes(token);
  }

  add(...tokens: string[]) {
    const now = this.#tokens();
    for (const t of tokens) if (!now.includes(t)) now.push(t);
    this.#el.className = now.join(" ");
  }

  remove(...tokens: string[]) {
    if (!this.#el.hasAttribute("class")) return;
    this.#el.className = this.#tokens()
      .filter((t) => !tokens.includes(t))
      .join(" ");
  }

  toggle(token: string, force?: boolean): boolean {
    const want = force ?? !this.contains(token);
    if (want) this.add(token);
    else this.remove(token);
    return want;
  }

  [Symbol.iterator]() {
    return this.#tokens()[Symbol.iterator]();
  }
}

/** Where a custom element's constructor finds what it is creating: set just before `new`. */
let constructing: { element: Element } | { document: Document; localName: string } | null = null;

export class HTMLElement extends Element {
  constructor() {
    const c = constructing;
    constructing = null;
    // An upgrade: the constructor runs on the element that is already in the tree.
    if (c && "element" in c) return c.element as HTMLElement;
    if (c) {
      super(c.document, c.localName, HTML_NS);
      return;
    }
    // `new MyElement()` in the app's own code.
    const doc = currentDocument();
    const name = doc.customElements?.nameOf(new.target);
    if (!name) throw new TypeError("Illegal constructor: this class is not a defined custom element");
    super(doc, name, HTML_NS);
    setState(this, "custom");
  }

  get hidden(): boolean {
    return this.hasAttribute("hidden");
  }

  set hidden(value: boolean) {
    this.toggleAttribute("hidden", !!value);
  }

  get title(): string {
    return this.getAttribute("title") ?? "";
  }

  set title(value: string) {
    this.setAttribute("title", value);
  }

  get lang(): string {
    return this.getAttribute("lang") ?? "";
  }

  set lang(value: string) {
    this.setAttribute("lang", value);
  }
}

export class HTMLTemplateElement extends HTMLElement {
  #content: DocumentFragment | null = null;

  get content(): DocumentFragment {
    return (this.#content ??= nodeDocument(this).templateDocument.createDocumentFragment());
  }

  get innerHTML(): string {
    return serializeChildren(this.content);
  }

  set innerHTML(html: string) {
    replaceWithMarkup(this.content, html, this);
  }
}

export class HTMLSlotElement extends HTMLElement {
  get name(): string {
    return this.getAttribute("name") ?? "";
  }

  set name(value: string) {
    this.setAttribute("name", value);
  }

  assignedNodes(): Node[] {
    return [];
  }

  assignedElements(): Element[] {
    return [];
  }
}

/** What a form control's properties are on the server: the markup the browser starts from (`value`, `checked`, `selected`,
 * `open` are attributes there), so a `.value=${x}` or a `bind` is drawn into the page and the client keeps what it finds. */
const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));

export class HTMLInputElement extends HTMLElement {
  get value(): string {
    return this.getAttribute("value") ?? "";
  }

  set value(value: unknown) {
    if (text(value) === "") this.removeAttribute("value");
    else this.setAttribute("value", text(value));
  }

  get checked(): boolean {
    return this.hasAttribute("checked");
  }

  set checked(value: boolean) {
    this.toggleAttribute("checked", !!value);
  }

  get valueAsNumber(): number {
    return this.value === "" ? NaN : Number(this.value);
  }

  set valueAsNumber(value: number) {
    this.value = Number.isNaN(value) ? "" : String(value);
  }

  get valueAsDate(): Date | null {
    return this.value === "" ? null : new Date(this.value);
  }

  /** The text the control's type writes a date as: `2026-12-15`, `07:30`, `2026-12`, `2026-W51`. */
  set valueAsDate(value: Date | null) {
    this.value = value === null || Number.isNaN(value.getTime()) ? "" : dateText(this.getAttribute("type"), value);
  }
}

/** A date as the text of an input of that type, in UTC, as the browser writes it. */
function dateText(type: string | null, date: Date): string {
  const iso = date.toISOString();
  if (type === "time") {
    // Seconds and milliseconds only when they are not zero.
    if (iso.slice(20, 23) !== "000") return iso.slice(11, 23);
    return iso.slice(11, iso.slice(17, 19) !== "00" ? 19 : 16);
  }
  if (type === "month") return iso.slice(0, 7);
  if (type === "week") {
    // The ISO week: the one that holds the Thursday of this one.
    const thursday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 4 - (date.getUTCDay() || 7)));
    const week = Math.ceil(((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
    return `${String(thursday.getUTCFullYear()).padStart(4, "0")}-W${String(week).padStart(2, "0")}`;
  }
  return iso.slice(0, 10);
}

export class HTMLTextAreaElement extends HTMLElement {
  get value(): string {
    return this.textContent as string;
  }

  set value(value: unknown) {
    this.textContent = text(value);
  }
}

export class HTMLOptionElement extends HTMLElement {
  get value(): string {
    return this.getAttribute("value") ?? (this.textContent as string);
  }

  get selected(): boolean {
    return this.hasAttribute("selected");
  }

  set selected(value: boolean) {
    this.toggleAttribute("selected", !!value);
  }
}

/** A select takes its value, or its values, before its options are drawn into it (attributes come before content), so it
 * keeps the choice and marks the options when the page is written (`choose`). */
export class HTMLSelectElement extends HTMLElement {
  #chosen: string[] | null = null;

  get value(): string {
    return this.#chosen?.[0] ?? "";
  }

  set value(value: unknown) {
    this.#chosen = [text(value)];
  }

  get selectedValues(): string[] {
    return this.#chosen ?? [];
  }

  set selectedValues(values: string[]) {
    this.#chosen = [...values];
  }

  /** Mark the options the choice names. */
  choose() {
    if (this.#chosen === null) return;
    for (const option of this.querySelectorAll("option") as HTMLOptionElement[]) option.selected = this.#chosen.includes(option.value);
  }
}

export class HTMLDetailsElement extends HTMLElement {
  get open(): boolean {
    return this.hasAttribute("open");
  }

  set open(value: boolean) {
    this.toggleAttribute("open", !!value);
  }
}

export class SVGElement extends Element {}

/** The document `new MyElement()` creates its element in: the current request's. Set by the window. */
let currentDocument: () => Document = () => fail("No document to create an element in.", "InvalidStateError");
export function setCurrentDocument(get: () => Document) {
  currentDocument = get;
}

const HTML_CLASSES: Record<string, new () => HTMLElement> = {
  template: HTMLTemplateElement,
  slot: HTMLSlotElement,
  input: HTMLInputElement,
  textarea: HTMLTextAreaElement,
  select: HTMLSelectElement,
  option: HTMLOptionElement,
  details: HTMLDetailsElement,
};

/** Create an element. `sync`: construct a defined custom element now, as `createElement()` does; otherwise it
 * is left to upgrade, as the parser and `cloneNode()` do. */
export function createElement(doc: Document, localName: string, ns: string | null, sync: boolean): Element {
  if (ns === HTML_NS) {
    const definition = sync && doc.live ? doc.customElements?.definition(localName) : undefined;
    if (definition) {
      constructing = { document: doc, localName };
      try {
        const el = new definition.ctor();
        setState(el, "custom");
        return el;
      } catch (error) {
        errors.report(error, null);
        const el = withPrototype(doc, localName, HTMLElement);
        setState(el, "failed");
        return el;
      } finally {
        constructing = null;
      }
    }
    return withPrototype(doc, localName, HTML_CLASSES[localName] ?? HTMLElement);
  }
  if (ns === SVG_NS) return new SVGElement(doc, localName, ns);
  return new Element(doc, localName, ns);
}

/** A built-in HTML element of class `cls`. */
function withPrototype(doc: Document, localName: string, cls: new () => HTMLElement): HTMLElement {
  constructing = { document: doc, localName };
  return new cls();
}

/** Upgrade an element to its definition: the constructor runs on it, then its attributes are reported and it
 * connects. A constructor that throws leaves it failed, reported. */
export function upgrade(el: Element, definition: Definition) {
  if (el.customState !== "undefined") return;
  Object.setPrototypeOf(el, definition.ctor.prototype);
  constructing = { element: el };
  try {
    const result = new definition.ctor();
    if (result !== el) throw new TypeError(`The constructor of <${el.localName}> did not return the element being upgraded`);
  } catch (error) {
    constructing = null;
    setState(el, "failed");
    errors.report(error, el);
    return;
  }
  setState(el, "custom");
  for (const a of [...el.attributes]) {
    if (!definition.observed.has(a.name)) continue;
    try {
      (el as unknown as { attributeChangedCallback(...a: unknown[]): void }).attributeChangedCallback(a.name, null, a.value, null);
    } catch (error) {
      errors.report(error, el);
    }
  }
  if (el.isConnected) callback(el, "connectedCallback");
}

/** A custom element's class. */
export type ElementClass = new () => HTMLElement;

export interface Definition {
  name: string;
  ctor: ElementClass;
  observed: Set<string>;
}

export class CustomElementRegistry {
  #byName = new Map<string, Definition>();
  #byCtor = new Map<Function, Definition>();
  #waiting = new Map<string, { promise: Promise<ElementClass>; resolve(c: ElementClass): void }>();
  /** Documents whose elements upgrade as definitions arrive, each with how to run code in its request. */
  readonly documents = new Set<Document>();

  define(name: string, ctor: ElementClass) {
    if (!isCustomName(name)) fail(`'${name}' is not a valid custom element name.`, "SyntaxError");
    if (this.#byName.has(name)) fail(`'${name}' has already been defined.`, "NotSupportedError");
    if (this.#byCtor.has(ctor)) fail("This constructor has already been defined under another name.", "NotSupportedError");
    const observed = new Set<string>(
      ((ctor as unknown as { observedAttributes?: Iterable<string> }).observedAttributes ?? []) as Iterable<string>,
    );
    const definition: Definition = { name, ctor, observed };
    this.#byName.set(name, definition);
    this.#byCtor.set(ctor, definition);
    for (const doc of this.documents) {
      doc[RUN](() => {
        const pending = [...shadowIncluding(doc)].filter(
          (n): n is Element => n instanceof Element && n.customState === "undefined" && n.localName === name,
        );
        for (const el of pending) upgrade(el, definition);
      });
    }
    const waiting = this.#waiting.get(name);
    if (waiting) {
      this.#waiting.delete(name);
      waiting.resolve(ctor);
    }
  }

  get(name: string): ElementClass | undefined {
    return this.#byName.get(name)?.ctor;
  }

  getName(ctor: ElementClass): string | null {
    return this.#byCtor.get(ctor)?.name ?? null;
  }

  whenDefined(name: string): Promise<ElementClass> {
    const ctor = this.get(name);
    if (ctor) return Promise.resolve(ctor);
    let waiting = this.#waiting.get(name);
    if (!waiting) {
      let resolve!: (c: ElementClass) => void;
      const promise = new Promise<ElementClass>((r) => (resolve = r));
      this.#waiting.set(name, (waiting = { promise, resolve }));
    }
    return waiting.promise;
  }

  upgrade(root: Node) {
    for (const n of [...shadowIncluding(root)]) {
      const definition = n instanceof Element ? this.#byName.get(n.localName) : undefined;
      if (definition) upgrade(n as Element, definition);
    }
  }

  definition(name: string): Definition | undefined {
    return this.#byName.get(name);
  }

  definitionOf(el: Element): Definition | undefined {
    return this.#byCtor.get(el.constructor);
  }

  nameOf(ctor: Function): string | undefined {
    return this.#byCtor.get(ctor)?.name;
  }
}

export class Document extends ParentNode {
  /** Custom elements upgrade, connect and disconnect: false while parsing and in template documents. */
  live = false;
  /** Where its custom elements are defined; null in a template document. */
  customElements: CustomElementRegistry | null;
  /** The window, set by it. */
  defaultView: (EventTargetImpl & { location?: unknown }) | null = null;
  cookie = "";
  readonly readyState = "complete";
  #template: Document | null = null;

  constructor(customElements: CustomElementRegistry | null = null) {
    super(null);
    this.customElements = customElements;
  }

  [RUN](fn: () => void) {
    fn();
  }

  get nodeType() {
    return DOCUMENT_NODE;
  }

  get nodeName() {
    return "#document";
  }

  get textContent(): null {
    return null;
  }

  set textContent(_value: string | null) {}

  /** Where templates keep their content, inert: nothing upgrades there. */
  get templateDocument(): Document {
    if (!this.customElements) return this;
    return (this.#template ??= new Document(null));
  }

  get documentElement(): Element | null {
    return this.firstElementChild;
  }

  get head(): Element | null {
    return this.documentElement?.children.find((e) => e.localName === "head") ?? null;
  }

  get body(): Element | null {
    return this.documentElement?.children.find((e) => e.localName === "body") ?? null;
  }

  get title(): string {
    return this.querySelector("title")?.textContent?.trim() ?? "";
  }

  get activeElement(): Element | null {
    return this.body;
  }

  get location(): unknown {
    return this.defaultView?.location ?? null;
  }

  [PARENT](_event: Event): EventTargetImpl | null {
    return this.defaultView;
  }

  createElement(localName: string): Element {
    if (!VALID_TAG.test(localName)) fail(`'${localName}' is not a valid element name.`, "InvalidCharacterError");
    return createElement(this, localName.toLowerCase(), HTML_NS, true);
  }

  createElementNS(ns: string | null, qualifiedName: string): Element {
    if (!VALID_TAG.test(qualifiedName)) fail(`'${qualifiedName}' is not a valid element name.`, "InvalidCharacterError");
    return createElement(this, qualifiedName, ns, true);
  }

  createTextNode(data: string): Text {
    return new Text(this, String(data));
  }

  createComment(data: string): Comment {
    return new Comment(this, String(data));
  }

  createDocumentFragment(): DocumentFragment {
    return new DocumentFragment(this);
  }

  importNode<T extends Node>(node: T, deep = false): T {
    return clone(node, this, deep) as T;
  }

  adoptNode<T extends Node>(node: T): T {
    node.parentNode?.removeChild(node);
    setDocument(node, this);
    return node;
  }

  createRange(): Range {
    return new Range();
  }
}

/** A range between two children of one parent, which is what a server render deletes. */
export class Range {
  #start: [Node, number] | null = null;
  #end: [Node, number] | null = null;

  setStart(node: Node, offset: number) {
    this.#start = [node, offset];
  }

  setEnd(node: Node, offset: number) {
    this.#end = [node, offset];
  }

  setStartAfter(node: Node) {
    this.setStart(node.parentNode!, node.parentNode!.childNodes.indexOf(node) + 1);
  }

  setEndBefore(node: Node) {
    this.setEnd(node.parentNode!, node.parentNode!.childNodes.indexOf(node));
  }

  deleteContents() {
    const [parent, from] = this.#start!;
    const [endParent, to] = this.#end!;
    if (parent !== endParent) fail("The server render deletes ranges within one parent only.", "NotSupportedError");
    for (const n of parent.childNodes.slice(from, to)) parent.removeChild(n);
  }
}
