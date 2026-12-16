/**
 * Resumable output: after a render, the page's markup is the templates' own (no comment markers, no attribute of the
 * framework's), and each host that drew a template carries one `<script type="application/earkeep+json">` as its last
 * child, which addresses the host's dynamic parts by position in the tree (docs: SSR-23 to SSR-27, SSR-33).
 *
 * The writer reads the parts the render made (the roots each container holds, `partRoots`) while the markers still
 * stand, turns them into paths and ranges, then removes the markers and appends the scripts. A host it cannot describe
 * (a tag the build does not list) gets a script that says so, and the
 * page renders it client-side: the stale host of SSR-26.
 */
import { parseFragment, serializeChildren } from "./dom/html.ts";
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
  type GlobalScript,
  type HostScript,
  type ItemScript,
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
  | { kind: "empty" | "text" | "html" | "node" }
  | { kind: "list"; parts: ChildLike[] }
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
  /** The host the paths are from. */
  host: Node;
  checks: Check[];
  /** An event the bootstrap does not listen for was left out of the script: the host cannot sleep (BLD-18). */
  wakeLoad?: boolean;
  /** How many repeats and conditionals the part being described is inside. */
  nested: number;
  /** The `.prevent` events of parts inside a repeat or a conditional, each by its path from the host: the bootstrap flags
   * their nodes as it does a part of the host itself (BLD-18). */
  flags: PartScript[];
  /** The indexes of the build's own events the host binds anywhere in its drawing (`HostScript.t`). */
  types: Set<number>;
  /** The listeners of the document and the window the host binds anywhere in its drawing (`HostScript.d`). */
  globals: GlobalScript[];
}

/** The `<tbody>`s the writer made for rows written directly in a table (BLD-16): a parser puts them there, so the page says so. */
const implied = new WeakSet<Element>();
/** What ends a run of rows in a table: the start tag of one of these closes the `<tbody>` a parser made. */
const STRUCTURE = new Set(["caption", "colgroup", "col", "thead", "tbody", "tfoot"]);
const structure = (n: Node) => n instanceof Element && STRUCTURE.has(n.localName);
const blank = (n: Node) => n instanceof Text && n.data.trim() === "";

const isMarker = (n: Node | null) => n instanceof Comment && (n.data === START || n.data === END);
const normalized = (text: string) => text.replace(/\r\n?/g, "\n");

/** A position in a container: the gap (the elements before it) and the units into it (SSR-25). */
interface Pos {
  g: number;
  u: number;
}

/** The units a node adds to its gap: the text's UTF-16 units, one for a comment of the template, none for a marker. */
const unitsOf = (n: Node): number => (n instanceof Text ? normalized(n.data).length : n instanceof Comment && !isMarker(n) ? 1 : 0);

/** Rows written directly in `table` are put in a `<tbody>` of their own (one for each run, up to the next caption, group or body), with the
 * markers and the blank text before the first row: the parser's tree, the one the paths count in. The browser takes them out again when
 * its element marks the drawing, and the live tree is the one a client render makes. */
function impliedBodies(table: Element) {
  const nodes = [...table.childNodes];
  for (let i = 0; i < nodes.length; i++) {
    const row = nodes[i];
    if (!(row instanceof Element && row.localName === "tr")) continue;
    let from = i;
    while (from > 0 && (isMarker(nodes[from - 1]) || blank(nodes[from - 1]))) from--;
    let to = i;
    while (to + 1 < nodes.length && !structure(nodes[to + 1])) to++;
    // Only ranges that begin and end inside the run go in with it: the end of one that began before (a <thead> a part wrote) stays out, and so does
    // whatever follows the start of one that ends after it (a <tfoot> a part wrote), or it would begin in the <tbody> and end in the table.
    const end = to;
    let depth = 0;
    for (let k = from; k < i; k++) {
      const n = nodes[k];
      if (!isMarker(n)) continue;
      if ((n as Comment).data === START) depth++;
      else if (depth) depth--;
      else from = k + 1;
    }
    const open: number[] = [];
    for (let k = from; k <= to; k++) {
      const n = nodes[k];
      if (!isMarker(n)) continue;
      if ((n as Comment).data === START) open.push(k);
      else open.pop();
    }
    if (open.length) to = open[0] - 1;
    // A range that begins before the first row and ends after the run holds the rows as they are (the parser's tbody will not match, which the check of SSR-27 reports).
    if (to < i) {
      i = end;
      continue;
    }
    const body = table.ownerDocument!.createElement("tbody");
    table.insertBefore(body, nodes[from]);
    for (const node of nodes.slice(from, to + 1)) body.appendChild(node);
    implied.add(body);
    i = to;
  }
}

/** Every table of the tree, the ones in shadow roots and templates included. */
function tablesIn(parent: Node) {
  for (const child of parent.childNodes) {
    if (!(child instanceof Element)) continue;
    if (child instanceof HTMLTemplateElement) tablesIn(child.content);
    const shadow = shadowOf(child);
    if (shadow) tablesIn(shadow);
    tablesIn(child);
    if (child.localName === "table") impliedBodies(child);
  }
}

/** The position just before `node` in `parent`, or at the end of it: after the `<style>` of a shadow root's adopted sheets, as the bootstrap counts. */
function posBefore(parent: Node, node: Node | null): Pos {
  // A closed root's element removes the styles before it binds its parts, so they are not counted there.
  let g = parent instanceof ShadowRoot && parent.mode !== "closed" ? parent.adoptedStyleSheets.length : 0;
  let u = 0;
  let inGap = true;
  for (let n = node ? node.previousSibling : parent.lastChild; n; n = n.previousSibling) {
    if (n instanceof Element) {
      inGap = false;
      g++;
    } else if (inGap) u += unitsOf(n);
  }
  return { g, u };
}

/** The index of `node` among its parent's elements, as the bootstrap counts them. */
const elementsBefore = (node: Node): number => posBefore(node.parentNode!, node).g;

/** The steps from `base` to `node`: element indexes, and -1 into a shadow root. */
function pathFrom(node: Node, base: Node): number[] {
  const steps: number[] = [];
  for (let n = node; n !== base;) {
    if (n instanceof ShadowRoot) {
      steps.unshift(-1);
      n = n.host;
    } else {
      steps.unshift(elementsBefore(n));
      n = n.parentNode!;
    }
  }
  return steps;
}

/** The range a part is written inside (an item, a branch): its container, where it starts, and the path to the container from the host. */
interface Frame {
  container: Node;
  at: number[];
  r: number;
  f: number;
}

/** A position of `container` as a part inside `frame` writes it: counted from the frame's start when it is in the frame's own container. */
function written(container: Node, pos: Pos, frame: Frame | null): Pos {
  if (!frame || container !== frame.container) return pos;
  const g = pos.g - frame.r;
  return { g, u: g === 0 ? pos.u - frame.f : pos.u };
}

/** A path from the host as a part inside `frame` writes it: the first step counts from the frame's first element. */
function pathIn(path: number[], frame: Frame | null): number[] {
  if (!frame) return path;
  const rest = path.slice(frame.at.length);
  return rest.length ? [rest[0] - frame.r, ...rest.slice(1)] : [];
}

/** What a part covers: the container, the nodes between its markers (or all a sole part's element holds), and the positions it starts and ends at. */
function rangeOf(part: ChildLike): { container: Node; nodes: Node[]; start: Pos; end: Pos } {
  if (part.host) {
    // A table's whole content, rows among it: the `<tbody>` made for them is where they are.
    const only = part.host.firstChild;
    const container = only instanceof Element && implied.has(only) && only === part.host.lastChild ? only : part.host;
    return {
      container,
      nodes: [...container.childNodes],
      start: posBefore(container, container.firstChild),
      end: posBefore(container, null),
    };
  }
  const nodes: Node[] = [];
  for (let n = part.start!.nextSibling!; n !== part.end; n = n.nextSibling!) nodes.push(n);
  const container = part.start!.parentNode!;
  return { container, nodes, start: posBefore(container, part.start), end: posBefore(container, part.end) };
}

/** Whether two texts side by side, a marker or an empty text between them or not, are a carriage return and a newline: a parser reads
 * them as one newline, a unit fewer than the nodes hold. Looked for anywhere a host holds text, markup and ranges included. */
function splitsCRLF(parent: Node): boolean {
  let prev: Text | null = null;
  for (const child of parent.childNodes) {
    if (isMarker(child)) continue;
    if (child instanceof Text) {
      if (!child.data) continue;
      if (prev?.data.endsWith("\r") && child.data.startsWith("\n")) return true;
      prev = child;
      continue;
    }
    prev = null;
    if (!(child instanceof Element)) continue;
    const shadow = shadowOf(child);
    if ((child instanceof HTMLTemplateElement && splitsCRLF(child.content)) || (shadow && splitsCRLF(shadow)) || splitsCRLF(child))
      return true;
  }
  return false;
}

function textPart(part: ChildLike, frame: Frame | null, ctx: Ctx): PartScript {
  const node = part.textNode!;
  const container = node.parentNode!;
  const start = posBefore(container, part.start ?? node);
  const value = normalized(node.data).replaceAll("\0", "\uFFFD");
  const path = pathFrom(container, ctx.host);
  ctx.checks.push({ path, text: { g: start.g, f: start.u, value } });
  const at = written(container, start, frame);
  const script: PartScript = { k: KIND.text, a: pathIn(path, frame), g: at.g, f: at.u };
  // Something after it in its gap (text, a comment of the template) says where it ends: nothing after it, and it ends with the gap.
  let after = node.nextSibling;
  while (after && !(after instanceof Element) && !unitsOf(after)) after = after.nextSibling;
  if (after && !(after instanceof Element)) script.l = value.length;
  return script;
}

/** Events a browser sends with `composed: false`: they stop at a shadow root, so the bootstrap's listener on the document never hears them from inside one. */
const UNCOMPOSED = new Set(
  (
    "change submit reset select toggle beforetoggle scroll scrollend invalid cancel close formdata slotchange abort error " +
    "play pause playing ended timeupdate loadedmetadata loadeddata canplay canplaythrough volumechange durationchange progress loadstart " +
    "ratechange seeked seeking waiting stalled suspend emptied mouseenter mouseleave pointerenter pointerleave"
  ).split(" "),
);

/** Whether the bootstrap hears an event of `el` when it is one that stops at a shadow root: it is not in one, or the root is an
 * one of a host that is described (its script has the bootstrap listen on the root, if it is open: a closed one is not described). */
function heardAtRoot(el: Element): boolean {
  let node: Node = el;
  while (node.parentNode) node = node.parentNode;
  return !(node instanceof ShadowRoot) || partRoots().has(node);
}

/** The part of an event the bootstrap hears, or none when the host cannot sleep through it: a type it does not listen for (neither
 * of the ten nor in the build's list), or one that stops at a shadow root it has no listener on: not the root of a described host (BLD-18). The modifiers that decide
 * before any code loads are bits of `e`: 1 `.prevent`, 2 `.stop`, 4 `.self` (they apply only when the event's target is the node).
 * Every other modifier is kept: the replay runs the handlers. */
function eventPart(type: string, mods: readonly string[], el: Element, a: number[], path: number[], ctx: Ctx): PartScript | null {
  // The ten the bootstrap always hears, then the build's own (`BuildTables.events`, which its bootstrap is given too).
  const n = [...EVENTS, ...ctx.tables.events].indexOf(type);
  if (n < 0 || (UNCOMPOSED.has(type) && !heardAtRoot(el))) {
    ctx.wakeLoad = true;
    return null;
  }
  const prevent = mods.includes("prevent");
  // Only a listener that is not passive can prevent, and the bootstrap makes the build's own events so for the ones its templates bind with `.prevent`:
  // another reaching here is a spread's, which the build never saw.
  if (prevent && n >= EVENTS.length && !ctx.tables.blocking.includes(type)) {
    ctx.wakeLoad = true;
    return null;
  }
  if (n >= EVENTS.length) ctx.types.add(n);
  const stop = mods.includes("stop");
  const e = (prevent ? 1 : 0) | (stop ? 2 : 0) | ((prevent || stop) && mods.includes("self") ? 4 : 0);
  // What the bootstrap does before any code loads is done for the node of a part the script lists: a part inside a repeat
  // or a conditional is listed again, by its path from the host, among the host's own (BLD-18).
  if (ctx.nested && e) ctx.flags.push({ k: KIND.event, a: path, n, e });
  return e ? { k: KIND.event, a, n, e } : { k: KIND.event, a, n };
}

/** A `@document:` or `@window:` listener: no event has the host on its path, so the host's record lists it apart from the parts (`d`) and the
 * bootstrap wakes the host for an event that reaches the document or the window. What a `.stop` does is for the listeners it would stop, and
 * a `.prevent.self` is decided by a target the bootstrap does not look at: the host cannot sleep through those, nor through an event
 * the bootstrap does not hear (BLD-18). */
function globalPart(part: AttrLike, ctx: Ctx): void {
  const [where, type] = part.key.split(":");
  const n = [...EVENTS, ...ctx.tables.events].indexOf(type);
  const prevent = part.mods.includes("prevent");
  if (
    n < 0 ||
    part.mods.includes("stop") ||
    (prevent && part.mods.includes("self")) ||
    (prevent && n >= EVENTS.length && !ctx.tables.blocking.includes(type))
  ) {
    ctx.wakeLoad = true;
    return;
  }
  const script: GlobalScript = {
    n,
    ...(where === "window" ? { w: 1 } : {}),
    ...(prevent ? { e: 1 } : {}),
    ...(part.mods.includes("capture") ? { c: 1 } : {}),
  };
  // The same listener in each item of a repeat is one entry.
  if (!ctx.globals.some((one) => JSON.stringify(one) === JSON.stringify(script))) ctx.globals.push(script);
}

/** The parts of one attribute-position binding. Only events and properties are on the wire: the browser finds every other
 * binding by the template's own walk (a ref, a spread's attributes, a choice), which is why they leave nothing in the script. */
function attrParts(part: AttrLike, frame: Frame | null, ctx: Ctx): PartScript[] {
  const path = pathFrom(part.el, ctx.host);
  const a = pathIn(path, frame);
  ctx.checks.push({ path, tag: part.el.localName });
  switch (part.kind) {
    case "event":
      return [eventPart(part.key, part.mods, part.el, a, path, ctx)].filter((one) => one !== null);
    case "spread":
      // The listeners of the record the render ended with are events like a template's own.
      return [...part.spreading!.listeners.keys()]
        .map((key) => {
          const { name, mods } = listenerOf(key);
          return eventPart(name, mods, part.el, a, path, ctx);
        })
        .filter((one) => one !== null);
    case "global":
      globalPart(part, ctx);
      return [];
    case "ref":
      return [];
    default:
      return [{ k: part.kind === "attr" || part.kind === "bool" ? KIND.attribute : KIND.property, a }];
  }
}

/** A part that is a range: where it starts, how many elements it holds and where it ends, in the frame's terms. */
function rangeScript(container: Node, start: Pos, end: Pos, frame: Frame | null, ctx: Ctx): PartScript {
  const path = pathFrom(container, ctx.host);
  const at = written(container, start, frame);
  const m = end.g - start.g;
  const script: PartScript = { k: KIND.conditional, a: pathIn(path, frame), r: at.g };
  if (container instanceof Element && implied.has(container)) script.b = 1;
  if (at.u) script.f = at.u;
  script.m = m;
  // The units after its last element, or its length when it holds none.
  const l = m ? end.u : end.u - start.u;
  if (l) script.l = l;
  return script;
}

/** Whether a parser gives `nodes` another shape where they stand than the one they have: markup that is not valid in its container, or in
 * an ancestor of it (a `<div>` closes the `<p>` it is in, however deep). It is parsed with the ancestors it stands in, as the page is. */
function rearranged(container: Element | ShadowRoot, nodes: Node[], host: Node): boolean {
  const box = container.ownerDocument!.createElement("div");
  for (const node of nodes) box.appendChild(node.cloneNode(true));
  let written = serializeChildren(box);
  let up: Node = container;
  for (; up !== host && up instanceof Element; up = up.parentNode!) written = `<${up.localName}>${written}</${up.localName}>`;
  // Where the ancestors end: the host, or the content of its shadow root, which a parser reads as a template's.
  const context = up instanceof Element ? up : container.ownerDocument!.createElement("template");
  return serializeChildren(parseFragment(written, context)) !== written;
}

/** A comment of unsafe markup that reads as one of the markers, which the browser could not tell from them. */
const holdsMarker = (nodes: Node[]): boolean => nodes.some((n) => isMarker(n) || (n instanceof Element && holdsMarker([...n.childNodes])));

function childPart(part: ChildLike, frame: Frame | null, ctx: Ctx): PartScript {
  const { content } = part;
  if (content.kind === "text") return textPart(part, frame, ctx);
  const { container, nodes, start, end } = rangeOf(part);
  const path = pathFrom(container, ctx.host);
  nodes
    .filter((n): n is Element => n instanceof Element)
    .forEach((el, i) => ctx.checks.push({ path: [...path, start.g + i], tag: el.localName }));
  if (content.kind === "html") {
    if (rearranged(container as Element | ShadowRoot, nodes, ctx.host))
      throw new Unsupported("unsafe markup that the page's parser would rearrange");
    if (holdsMarker(nodes)) throw new Unsupported("unsafe markup holds a comment that reads as a marker");
  }
  const script = rangeScript(container, start, end, frame, ctx);
  if (content.kind === "html" || content.kind === "node") return { ...script, k: KIND.markup };
  if (content.kind === "template") {
    const inner: Frame = { container, at: path, r: start.g, f: start.u };
    ctx.nested++;
    const q = describeInstance(content.instance, inner, ctx);
    ctx.nested--;
    if (q.length) script.q = q;
    return script;
  }
  if (content.kind === "list") {
    script.k = KIND.list;
    if (content.parts.length) script.i = content.parts.map((item) => dropPath(childPart(item, frame, ctx)));
    return script;
  }
  if (content.kind !== "keyed") return script;
  script.k = KIND.repeat;
  if (!content.parts.length) return script;
  const items = content.parts.map((item) => childPart(item, frame, ctx));
  const y = content.keys.map((key) => fnv1a(String(key)));
  const shape = JSON.stringify(items[0].q ?? null);
  // Items of one shape, each beginning and ending at an element, share the parts and say only their widths.
  if (items.every((it) => it.k === KIND.conditional && it.m && !it.f && !it.l && JSON.stringify(it.q ?? null) === shape)) {
    const widths = items.map((it) => it.m!);
    const compact: PartScript = { k: KIND.repeat, a: script.a, r: script.r, m: items.length };
    if (widths.some((w) => w !== widths[0])) compact.w = widths;
    else if (widths[0] !== 1) compact.w = widths[0];
    if (script.b) compact.b = 1;
    compact.y = y;
    if (items[0].q) compact.q = items[0].q;
    return compact;
  }
  script.y = y;
  script.i = items.map(dropPath);
  return script;
}

/** An item of a list or of a repeat: a part of the list's container, which says no path of its own. */
function dropPath(script: PartScript): ItemScript {
  const item: Partial<PartScript> = { ...script };
  delete item.a;
  delete item.b;
  return item as ItemScript;
}

function describeInstance(instance: InstanceLike, frame: Frame | null, ctx: Ctx): PartScript[] {
  return instance.parts.flatMap((part) => ("el" in part ? attrParts(part, frame, ctx) : [childPart(part, frame, ctx)]));
}

/** The parts of what a host drew: its template's parts from the host, or what its one value holds. The container's own markers
 * enclose a root value, so a text, markup or node has no part, and a list or repeat has its items as parts of the host. */
function describeRoot(root: ChildLike, ctx: Ctx): PartScript[] {
  const { content } = root;
  let parts: PartScript[] = [];
  if (content.kind === "template") parts = describeInstance(content.instance, null, ctx);
  else if (content.kind === "text") textPart(root, null, ctx);
  else if (content.kind === "list" || content.kind === "keyed") parts = content.parts.map((item) => childPart(item, null, ctx));
  return [...parts, ...ctx.flags];
}

/** Whether `el` is inside a closed shadow root: its record is read by the element that owns the root, so it wakes on load, not by an event. */
function inClosedRoot(el: Element): boolean {
  for (let n: Node | null = el; n; n = n instanceof ShadowRoot ? n.host : n.parentNode)
    if (n instanceof ShadowRoot && n.mode === "closed") return true;
  return false;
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
    // A parser drops a NUL, or replaces it: the page says U+FFFD, which is as long, and the browser sets the NUL back (SSR-25).
    else if (child instanceof Text) child.data = child.data.replaceAll("\0", "\uFFFD");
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
  // A closed root is no part of what the bootstrap can read: the signature is of the light children alone.
  return root && root.mode !== "closed" ? { styles: root.adoptedStyleSheets.length, kids: kidsOf(root) } : null;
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
    | { host: Element; c: number; p: PartScript[]; o?: PartScript[]; t: number[]; d: GlobalScript[]; checks: Check[]; wakeLoad: boolean }
    | { host: Element; c: number; given?: true };
  let found: Found[] = [];
  const reasons = new Map<Element, string>();
  // The light-DOM hosts that are not described and were given children: put back as a fresh element has them (below).
  const putBack = new Set<Element>();
  // The hosts that gave content to one that is drawn again: they are drawn again too (the host that got it, by the one that gave).
  const gives = new Map<Element, Element>();
  tablesIn(doc);
  for (;;) {
    found = [];
    for (const host of hostsIn(doc)) {
      // A closed shadow root: the paths run from the root, which the bootstrap does not open (they go under `o`).
      const root = shadowOf(host);
      const closed = root?.mode === "closed";
      const ctx: Ctx = { tables, host: closed ? root! : host, checks: [], nested: 0, flags: [], types: new Set(), globals: [] };
      let c = -1;
      try {
        c = tables.indexOf("tags", host.localName) ?? -1;
        if (putBack.has(host)) {
          found.push({ host, c, given: true });
          continue;
        }
        if (c < 0) throw new Unsupported("its tag is not in the tag table");
        if (splitsCRLF(host)) throw new Unsupported("a text ends in a carriage return that a newline follows");
        const gave = gives.get(host);
        if (gave) throw new Unsupported(`its template gives content to <${gave.localName}>, which the browser draws again`);
        const p = describeRoot(partRoots<ChildLike>().get(shadowOf(host) ?? host)!, ctx);
        // Only what marks the drawing is read from a closed root's parts.
        const marks = (part: PartScript) => part.k === KIND.text || part.k >= KIND.repeat;
        found.push({
          host,
          c,
          p: closed ? [] : p,
          ...(closed ? { o: p.filter(marks) } : {}),
          t: closed ? [] : [...ctx.types].sort((a, b) => a - b),
          d: closed ? [] : ctx.globals,
          checks: ctx.checks,
          wakeLoad: closed || inClosedRoot(host) || ctx.wakeLoad === true,
        });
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
      // The key order of the wire format: v, c, s, p, t.
      script(host, {
        v: tables.v,
        c,
        s: fnv1a(signatureText(host, shadowView)),
        p: one.p,
        ...(one.o ? { o: one.o } : {}),
        ...(one.t.length ? { t: one.t } : {}),
        ...(one.d.length ? { d: one.d } : {}),
      });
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
    el.textContent = bootstrap(options.entry!, tables.events, tables.blocking);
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
