/**
 * Resumable output: after a render, the page's markup is the templates' own (no comment markers, no attribute of the
 * framework's), and each host that drew a template carries one `<script type="application/earkeep+json">` as its last
 * child, which addresses the host's dynamic parts by position in the tree (docs: SSR-23 to SSR-27, SSR-33).
 *
 * The writer reads the parts the render made (the roots each container holds, `partRoots`) while the markers still
 * stand, turns them into paths and ranges, then removes the markers and appends the scripts. A host it cannot describe
 * (a binding or content outside the script's kinds, a table the build does not list, two keys that hash alike) gets no
 * script, and the page renders it client-side: the stale host of SSR-26.
 */
import { Comment, Document, Element, HTMLTemplateElement, ShadowRoot, Text, shadowOf, type Node } from "./dom/nodes.ts";
import {
  END,
  EVENTS,
  KIND,
  START,
  fnv1a,
  givenOf,
  listenerOf,
  partRoots,
  bootstrap,
  type HostScript,
  type PartScript,
  type ResumeTables,
} from "../server_protocol.ts";

export interface ResumeOptions {
  /** The build's tables: a host whose tag is not in them is not resumable. */
  tables: ResumeTables;
  /** The URL of the runtime entry (a module that exports `wake`): the page gets the head bootstrap (SSR-29) that imports it
   * on the first wake. Without it the page has no bootstrap and each host is resolved when its element renders (SSR-28). A host that wakes
   * by itself gets a module script for the entry too, unless the page loads it already (the plugin puts one in every page). */
  entry?: string;
}

/** What a part's path must land on once the page is parsed again, for the development check. */
export interface Check {
  /** From the host: the node itself, or for a text part the container of its gap. */
  path: number[];
  /** The tag of the element the path lands on. */
  tag?: string;
  /** A text part: the gap's index, the offset into it and the text it must hold there. */
  text?: { g: number; f: number; value: string };
}

export interface ResumeResult {
  /** The checks of each host that got a script, in document order, or null for one that is drawn again (stale). */
  hosts: (Check[] | null)[];
  /** Why a host got none, as messages. */
  skipped: string[];
}

class Unsupported extends Error {}

/** The values of a host's `wake` attribute that wake it without an event; any other (or none) is a wake on interaction. */
const WAKES = new Set(["load", "idle", "visible"]);

/** The signature and the paths read the shadow root as the browser parses it: the server writes a `<style>` for each adopted stylesheet. */
export interface ShadowView {
  styles: number;
  kids: Element[];
}

export const isScript = (el: Element) => el.localName === "script" && el.getAttribute("type") === "application/earkeep+json";
export const kidsOf = (parent: { children: Element[] }) => parent.children.filter((e) => !isScript(e));

/** The signature text of a host: the tag names of its subtree in document order, the shadow root first, a nested host's own descendants left out. */
export function signatureText(
  host: Element,
  shadow: (el: Element) => ShadowView | null,
  kids: (parent: { children: Element[] }) => Element[] = kidsOf,
): string {
  const names = (el: Element): string[] => {
    const view = shadow(el);
    return [...(view ? [...Array<string>(view.styles).fill("style"), ...view.kids.flatMap(visit)] : []), ...kids(el).flatMap(visit)];
  };
  const visit = (el: Element): string[] => [el.localName, ...(el.localName.includes("-") ? [] : names(el))];
  return names(host).join();
}

// What a part looks like to the writer: the fields of the template module's parts, read by shape because the renderer and
// the app's modules may hold two copies of that module.

interface AttrLike {
  el: Element;
  kind: "attr" | "prop" | "bool" | "event" | "global" | "ref" | "spread" | "choices";
  key: string;
  mods: readonly string[];
  /** A spread's hold on its element, once it has a value: its listeners by key as written (`@click.prevent`). */
  spreading: { listeners: ReadonlyMap<string, unknown> } | null;
}

interface InstanceLike {
  parts: (AttrLike | ChildLike)[];
}

type ContentLike =
  | { kind: "empty" | "text" | "list" | "html" | "node" }
  | { kind: "template"; instance: InstanceLike }
  | { kind: "keyed"; keys: PropertyKey[]; parts: ChildLike[] };

interface ChildLike {
  start: Comment | null;
  end: Comment | null;
  host: Node | null;
  textNode: Text | null;
  content: ContentLike;
}

interface Ctx {
  tables: ResumeTables;
  checks: Check[];
  /** An event the bootstrap does not listen for was left out of the script: the host cannot sleep (BLD-18). */
  wakeLoad?: boolean;
  /** How many repeats and conditionals the part being described is inside. */
  nested: number;
  /** The `.prevent` events of parts inside a repeat or a conditional, each by its path from the host: the bootstrap flags
   * their nodes as it does a part of the host itself (BLD-18). */
  flags: PartScript[];
  /** The events (by index) some part prevents before the code loads, and some other part stops: the bootstrap prevents on any
   * flagged node of the path and cannot tell that a client render would have stopped the event below it (BLD-18). */
  prevents: Set<number>;
  stops: Set<number>;
}

const isMarker = (n: Node | null) => n instanceof Comment && (n.data === START || n.data === END);
const isTransparent = (n: Node | null) => n instanceof Text || isMarker(n);
const normalized = (text: string) => text.replace(/\r\n?/g, "\n");

/** The index of `node` among its parent's elements, as the bootstrap counts them: after the `<style>` of a shadow root's adopted sheets. */
function elementsBefore(node: Node): number {
  const parent = node.parentNode;
  let count = parent instanceof ShadowRoot ? parent.adoptedStyleSheets.length : 0;
  for (let p = node.previousSibling; p; p = p.previousSibling) if (p instanceof Element) count++;
  return count;
}

/** The steps from `base` to `node`: element indexes, and -1 into a shadow root. */
function pathFrom(node: Node, base: Node): number[] {
  const steps: number[] = [];
  for (let n = node; n !== base;) {
    if (n instanceof ShadowRoot) {
      steps.unshift(-1);
      n = n.host;
    } else {
      const parent = n.parentNode;
      // An item's second element, or what sits in a template's content: no step leads from the base to it.
      if (!parent) throw new Unsupported("a part is not reachable from its base by element steps");
      steps.unshift(elementsBefore(n));
      n = parent;
    }
  }
  return steps;
}

/** What a part covers: the container, the nodes between its markers (or all a sole part's element holds), and the elements before them. */
function rangeOf(part: ChildLike): { container: Node; nodes: Node[]; before: number } {
  if (part.host) return { container: part.host, nodes: [...part.host.childNodes], before: 0 };
  const nodes: Node[] = [];
  for (let n = part.start!.nextSibling!; n !== part.end; n = n.nextSibling!) nodes.push(n);
  return { container: part.start!.parentNode!, nodes, before: elementsBefore(part.start!) };
}

/** The elements of a branch or an item: it must begin and end with an element and hold no comment (BLD-17). */
function elementsOf(nodes: Node[]): Element[] {
  const real = nodes.filter((n) => !(n instanceof Text && n.data === ""));
  if (!(real[0] instanceof Element && real[real.length - 1] instanceof Element)) {
    throw new Unsupported("a branch or an item does not begin and end with an element");
  }
  if (real.some((n) => n instanceof Comment)) throw new Unsupported("a branch or an item holds a comment");
  return real.filter((n): n is Element => n instanceof Element);
}

function textPart(part: ChildLike, base: Node, prefix: number[], ctx: Ctx): PartScript {
  const node = part.textNode!;
  let first: Node = node;
  while (isTransparent(first.previousSibling)) first = first.previousSibling!;
  // The run of text the parser will make one node of: the text and the markers between.
  let offset = 0;
  let total = 0;
  let seen = false;
  let n: Node | null = first;
  for (; isTransparent(n); n = n!.nextSibling) {
    if (n === node) seen = true;
    if (n instanceof Text) {
      const length = normalized(n.data).length;
      if (!seen) offset += length;
      total += length;
    }
  }
  if (!(n === null || n instanceof Element)) throw new Unsupported("a comment follows a text part");
  const value = normalized(node.data);
  if (value.includes("\0")) throw new Unsupported("a text holds a NUL, which a parser replaces");
  const container = node.parentNode!;
  const a = pathFrom(container, base);
  const g = elementsBefore(first);
  ctx.checks.push({ path: [...prefix, ...a], text: { g, f: offset, value } });
  const script: PartScript = { k: KIND.text, a, g, f: offset };
  if (offset + value.length !== total) script.l = value.length;
  return script;
}

/** Events that stop at a shadow root (the spec's `composed: false`): the bootstrap's window listener never hears them from inside one. */
const UNCOMPOSED = new Set(["change", "submit"]);

const inShadowRoot = (el: Element): boolean => {
  let node: Node = el;
  while (node.parentNode) node = node.parentNode;
  return node instanceof ShadowRoot;
};

/** The part of an event the bootstrap hears, or none when the host cannot sleep through it: a type it does not listen for,
 * and one that never leaves the shadow root the element is in (BLD-18). Every modifier is kept: the replay runs the handlers. */
function eventPart(type: string, mods: readonly string[], el: Element, a: number[], base: number[], ctx: Ctx): PartScript | null {
  const n = (EVENTS as readonly string[]).indexOf(type);
  if (n < 0 || (UNCOMPOSED.has(type) && inShadowRoot(el))) {
    ctx.wakeLoad = true;
    return null;
  }
  const prevent = mods.includes("prevent");
  // The bootstrap prevents on a flagged node however far the event came from, which `.self` would not allow.
  if (prevent && mods.includes("self")) {
    ctx.wakeLoad = true;
    return null;
  }
  (prevent ? ctx.prevents : mods.includes("stop") ? ctx.stops : new Set()).add(n);
  // The default of an event is prevented before any code loads for the node of a part the script lists: a part inside a repeat
  // or a conditional is listed again, by its path from the host, among the host's own (BLD-18).
  if (ctx.nested && prevent) ctx.flags.push({ k: KIND.event, a: [...base, ...a], n, e: 1 });
  return prevent ? { k: KIND.event, a, n, e: 1 } : { k: KIND.event, a, n };
}

/** The parts of one attribute-position binding. Only events and properties are on the wire: the browser finds every other
 * binding by the template's own walk (a ref, a spread's attributes, a choice), which is why they leave nothing in the script. */
function attrParts(part: AttrLike, base: Node, prefix: number[], ctx: Ctx): PartScript[] {
  const a = pathFrom(part.el, base);
  ctx.checks.push({ path: [...prefix, ...a], tag: part.el.localName });
  switch (part.kind) {
    case "event":
      return [eventPart(part.key, part.mods, part.el, a, prefix, ctx)].filter((one) => one !== null);
    case "spread":
      // The listeners of the record the render ended with are events like a template's own.
      return [...part.spreading!.listeners.keys()]
        .map((key) => {
          const { name, mods } = listenerOf(key);
          return eventPart(name, mods, part.el, a, prefix, ctx);
        })
        .filter((one) => one !== null);
    case "global":
      // A document or window listener never has the host on its path, so no event can wake the host: it wakes on load.
      ctx.wakeLoad = true;
      return [];
    case "ref":
      return [];
    default:
      return [{ k: part.kind === "attr" || part.kind === "bool" ? KIND.attribute : KIND.property, a }];
  }
}

/** The tags of `elements` must be where the paths say, in the check. */
function expectElements(elements: Element[], path: number[], first: number, ctx: Ctx) {
  elements.forEach((el, i) => ctx.checks.push({ path: [...path, first + i], tag: el.localName }));
}

function childPart(part: ChildLike, base: Node, prefix: number[], ctx: Ctx): PartScript {
  const { content } = part;
  if (content.kind === "text") return textPart(part, base, prefix, ctx);
  const { container, nodes, before } = rangeOf(part);
  // A parser puts a <tbody> between a <table> and the rows written in it (BLD-16).
  if (container instanceof Element && container.localName === "table")
    throw new Unsupported("a part is a direct child of a <table> (BLD-16)");
  const a = pathFrom(container, base);
  const at = [...prefix, ...a];
  if (content.kind === "empty") return { k: KIND.conditional, a, r: before, m: 0 };
  if (content.kind === "template") {
    const elements = elementsOf(nodes);
    expectElements(elements, at, before, ctx);
    ctx.nested++;
    const q = describeInstance(content.instance, elements[0], [...at, before], ctx);
    ctx.nested--;
    const script: PartScript = { k: KIND.conditional, a, r: before, m: elements.length };
    if (q.length) script.q = q;
    return script;
  }
  if (content.kind !== "keyed") throw new Unsupported(`${content.kind} content`);
  if (!content.parts.length) return { k: KIND.repeat, a, r: before, m: 0 };
  const widths: number[] = [];
  const shapes: PartScript[][] = [];
  let index = before;
  for (const item of content.parts) {
    if (item.content.kind !== "template") throw new Unsupported("a repeat item is not a template");
    const elements = elementsOf(rangeOf(item).nodes);
    expectElements(elements, at, index, ctx);
    ctx.nested++;
    shapes.push(describeInstance(item.content.instance, elements[0], [...at, index], ctx));
    ctx.nested--;
    widths.push(elements.length);
    index += elements.length;
  }
  const y = content.keys.map((key) => fnv1a(String(key)));
  if (new Set(y).size !== y.length) throw new Unsupported("two keys of a repeat hash alike");
  const script: PartScript = { k: KIND.repeat, a, r: before, m: y.length };
  if (widths.some((w) => w !== widths[0])) script.w = widths;
  else if (widths[0] !== 1) script.w = widths[0];
  script.y = y;
  // The parts are written once, for every item: items that differ cannot share them.
  if (!shapes.every((s) => JSON.stringify(s) === JSON.stringify(shapes[0])))
    throw new Unsupported("the items of a repeat have different parts");
  if (shapes[0].length) script.q = shapes[0];
  return script;
}

function describeInstance(instance: InstanceLike, base: Node, prefix: number[], ctx: Ctx): PartScript[] {
  return instance.parts.flatMap((part) => ("el" in part ? attrParts(part, base, prefix, ctx) : [childPart(part, base, prefix, ctx)]));
}

/** The parts of what a host drew: its template's parts from the host, or the one part when it drew a text or a list. */
function describeRoot(root: ChildLike, host: Element, ctx: Ctx): PartScript[] {
  const { content } = root;
  const parts =
    content.kind === "template"
      ? describeInstance(content.instance, host, [], ctx)
      : content.kind === "empty"
        ? []
        : [childPart(root, host, [], ctx)];
  // A listener that stops an event the host also prevents elsewhere: the order of a client render cannot be told before the code loads.
  if ([...ctx.stops].some((n) => ctx.prevents.has(n))) ctx.wakeLoad = true;
  return [...parts, ...ctx.flags];
}

/** The hosts of a tree in document order: a shadow root's before the light children, a host before the hosts inside it. */
function* hostsIn(parent: Node): Generator<Element> {
  for (const child of parent.childNodes) {
    if (!(child instanceof Element)) continue;
    if (partRoots().has(shadowOf(child) ?? child)) yield child;
    const shadow = shadowOf(child);
    if (shadow) yield* hostsIn(shadow);
    yield* hostsIn(child);
  }
}

function removeMarkers(parent: Node) {
  for (const child of [...parent.childNodes]) {
    if (isMarker(child)) parent.removeChild(child);
    else if (child instanceof Element) {
      if (child instanceof HTMLTemplateElement) removeMarkers(child.content);
      const shadow = shadowOf(child);
      if (shadow) removeMarkers(shadow);
      removeMarkers(child);
    }
  }
}

const shadowView = (el: Element): ShadowView | null => {
  const root = shadowOf(el);
  return root ? { styles: root.adoptedStyleSheets.length, kids: kidsOf(root) } : null;
};

/** What a light-DOM host was given before it first drew (the nodes its parent's template or the page put in it, in order), if it was given something. */
function givenNodes(host: Element): Node[] {
  if (shadowOf(host)) return [];
  const nodes = (givenOf(host) ?? []) as Node[];
  return nodes.some((n) => !(n instanceof Text && n.data.trim() === "")) ? nodes : [];
}

/**
 * The host whose template drew `host`: the nearest above it that holds it in its own drawing (a shadow root's content, or what
 * lies between a light host's markers, less what that host was itself given), if any. A shadow root of an element that drew
 * nothing of ours, or a node a host was given, is passed: whoever drew those is further up.
 */
function drawnBy(host: Element, putBack: Set<Element>): Element | null {
  const way: Node[] = [host];
  for (let node: Node = host, parent = node.parentNode; parent; node = parent, parent = node.parentNode) {
    way.push(parent);
    if (parent instanceof ShadowRoot) return partRoots().has(parent) ? parent.host : drawnBy(parent.host, putBack);
    const root = parent instanceof Element && !putBack.has(parent) ? partRoots<ChildLike>().get(parent) : undefined;
    // What the host was given may sit deeper in its own drawing (in a slot): any node on the way that it was given is not its own.
    const given = root ? ((givenOf(parent) ?? []) as Node[]) : [];
    if (root && [root.start, root.end, ...rangeOf(root).nodes].includes(node as Comment) && !way.some((n) => given.includes(n)))
      return parent as Element;
  }
  return null;
}

/** Make the document resumable: no markers, and a script on each host the writer can describe. */
export function writeResume(doc: Node, options: ResumeOptions): ResumeResult {
  const { tables } = options;
  // The hosts in document order: the ones described, and the ones that are not, which the browser draws again.
  type Found =
    { host: Element; c: number; p: PartScript[]; checks: Check[]; wakeLoad: boolean } | { host: Element; c: number; given?: true };
  let found: Found[] = [];
  const reasons = new Map<Element, string>();
  // The light-DOM hosts that are not described and were given children: put back as a fresh element has them (below).
  const putBack = new Set<Element>();
  // The hosts that gave content to one that is drawn again: they are drawn again too (the host that got it, by the one that gave).
  const gives = new Map<Element, Element>();
  for (;;) {
    found = [];
    for (const host of hostsIn(doc)) {
      const ctx: Ctx = { tables, checks: [], nested: 0, flags: [], prevents: new Set(), stops: new Set() };
      let c = -1;
      try {
        c = tables.indexOf("tags", host.localName) ?? -1;
        if (putBack.has(host)) {
          found.push({ host, c, given: true });
          continue;
        }
        if (shadowOf(host)?.mode === "closed") throw new Unsupported("its shadow root is closed");
        if (c < 0) throw new Unsupported("its tag is not in the tag table");
        const gave = gives.get(host);
        if (gave) throw new Unsupported(`its template gives content to <${gave.localName}>, which the browser draws again`);
        const p = describeRoot(partRoots<ChildLike>().get(shadowOf(host) ?? host)!, host, ctx);
        found.push({ host, c, p, checks: ctx.checks, wakeLoad: ctx.wakeLoad === true });
      } catch (error) {
        if (!(error instanceof Unsupported)) throw error;
        reasons.set(host, `<${host.localName}> is not resumable: ${error.message}`);
        found.push({ host, c });
      }
    }
    // A light-DOM host the browser draws again must not wipe what it was given (SSR-26). When a host's template gave it the
    // content, that host is drawn again too, in the browser, and its content with it; and so on upward, one host at a time.
    // Content the page gave it is kept: the host is sent as a fresh element has its children, only those, which moves nodes
    // the other hosts' paths run through, so the hosts are described again.
    let changed = false;
    for (const one of found) {
      if ("p" in one || one.given || !givenNodes(one.host).length) continue;
      const drew = drawnBy(one.host, putBack);
      // An element that is no host of ours (it keeps a plain shadow root, say, and draws its light children) drew nothing we address.
      const from = found.find((f) => f.host === drew);
      if (!from) {
        one.host.replaceChildren(...givenNodes(one.host));
        putBack.add(one.host);
        changed = true;
      } else if (!gives.has(from.host) && "p" in from) {
        gives.set(from.host, one.host);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const skipped = found.flatMap(({ host }) => reasons.get(host) ?? []);
  removeMarkers(doc);
  const script = (host: Element, json: HostScript) => {
    const el = host.ownerDocument!.createElement("script");
    el.setAttribute("type", "application/earkeep+json");
    el.textContent = JSON.stringify(json);
    host.appendChild(el);
  };
  for (const one of found) {
    const { host, c } = one;
    // A host that wakes by itself some other way keeps what its author chose; any other value (or none) cannot hold it asleep.
    const holdsAsleep = "wakeLoad" in one ? one.wakeLoad : true;
    if (holdsAsleep && !WAKES.has(host.getAttribute("wake")!)) host.setAttribute("wake", "load");
    if ("p" in one) {
      // The key order of the wire format: v, c, s, p.
      script(host, { v: tables.v, c, s: fnv1a(signatureText(host, shadowView)), p: one.p });
    } else if (one.given) {
      // What is left is what the host was given, as a fresh element has it: its element keeps it and draws its own beside it (SSR-26).
      script(host, { v: tables.v, c, s: fnv1a(signatureText(host, shadowView)), u: 1, p: [] });
    } else {
      // A signature no tree has (they are unsigned): the host is stale, so its element clears the server's drawing and draws
      // its own, as soon as the page loads, when the browser has its code (SSR-26).
      script(host, { v: tables.v, c, s: -1, p: [] });
    }
  }
  const doc_ = doc as Document;
  const head = options.entry === undefined ? null : doc_.head;
  // A host that wakes by itself (load, idle, visible) needs the runtime without an event: a module script loads it, and it
  // wakes them (SSR-34).
  // The page's own script for the entry, if it has one. (A preload of it runs nothing, and nothing here says that another module
  // script imports it: its second load, by URL, is the module the page has already.)
  const loaded = doc_.querySelectorAll('script[type="module"][src]').some((el) => el.getAttribute("src") === options.entry);
  if (head && !loaded && found.some(({ host }) => WAKES.has(host.getAttribute("wake")!))) {
    const el = doc_.createElement("script");
    el.setAttribute("type", "module");
    el.setAttribute("src", options.entry!);
    doc_.body!.appendChild(el);
  }
  if (head) {
    const el = doc_.createElement("script");
    el.textContent = bootstrap(options.entry!);
    // After the charset (which must be in the first 1,024 bytes, as <meta charset> or as an http-equiv content type) and the content security policy that is to cover it.
    const metas = [...head.children].filter(
      (child) =>
        child.localName === "meta" &&
        (child.hasAttribute("charset") || /^(content-security-policy|content-type)$/i.test(child.getAttribute("http-equiv") ?? "")),
    );
    const after = metas.at(-1);
    head.insertBefore(el, after ? after.nextSibling : head.firstChild);
  }
  return { hosts: found.map((one) => ("checks" in one ? one.checks : null)), skipped };
}
