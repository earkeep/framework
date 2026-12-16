/**
 * What a resumable page's elements do with the server's drawing (SSR-26, SSR-28): a host's record (from the head
 * bootstrap's registry, or read lazily from the host's script when there is none) says where its dynamic parts are, and
 * the first render adopts the drawing in place instead of building it again.
 *
 * The record's parts hold the nodes their paths led to, so no path is read again but inside a range, whose items are found
 * from the part's node and the indexes the script holds. Before the first render the drawing is given the comment markers
 * the template's hydration walks (`serverDrawn` calls `resumeContainer`): a text part's node is split at the part's
 * offsets and each part is wrapped, where the record says. The hydration then adopts those nodes and checks them against
 * the template as it always has; what does not match is drawn again, as a stale host is.
 *
 * It is inert until `configureResume` is called (the runtime entry of a resumable build does), so a page of markers works
 * as before.
 */
import { END, START } from "../scan.ts";
import { fnv1a, KIND, type BuildTables, type HostScript, type PartScript } from "./wire.ts";

/** A part of a record: the script's part with the node its path led to. */
export interface BoundPart extends PartScript {
  x: Element | ShadowRoot;
}

/** What the bootstrap, or the lazy read, makes of a host's script. */
export interface HostRecord extends HostScript {
  p: BoundPart[];
}

export interface ResumeConfig {
  /** The build's tables: the build id and the tags a host's script may name. */
  tables: BuildTables;
  /** Loads the module that defines `tag`, when a wake needs it (nothing else loads an element of a resumable page). */
  load?: (tag: string) => Promise<unknown> | void;
  /** How long a wake waits for a host's module and first render before it gives up on the host, in ms. Default 10,000. */
  patience?: number;
}

let config: ResumeConfig | null = null;

/** Turn resuming on: the elements of the page adopt what their host scripts describe. */
export function configureResume(options: ResumeConfig): void {
  config = options;
}

/** The configuration, once `configureResume` has been called. */
export const resumeConfig = (): ResumeConfig | null => config;

const REGISTRY = Symbol.for("earkeep.resume");
const TYPE = "application/earkeep+json";

/** Hosts to their record, or 0 when stale: the bootstrap's `WeakMap`, or one made here when the page has no bootstrap. */
export function registry(): WeakMap<object, HostRecord | 0> {
  return ((globalThis as Record<symbol, WeakMap<object, HostRecord | 0>>)[REGISTRY] ??= new WeakMap());
}

/** The tag names the signature hashes: the shadow root's elements, then the light children's, a nested host's own left out. */
function tagsOf(node: Element): string[] {
  const names = (el: Element): string[] =>
    [...(el.shadowRoot?.children ?? []), ...el.children].flatMap((e) => [e.localName, ...(e.localName.includes("-") ? [] : names(e))]);
  return names(node);
}

/** The node a path leads to from `base`: an index is an element child, -1 the shadow root. Undefined when it leads nowhere. */
function walk(base: Element, path: number[]): Element | ShadowRoot | undefined {
  let node: Element | ShadowRoot | undefined = base;
  for (const step of path) node = step < 0 ? ((node as Element | undefined)?.shadowRoot ?? undefined) : node?.children[step];
  return node;
}

/** The parts of a script with their nodes found from `base`. Throws when a path leads nowhere. */
function bind(base: Element, parts: PartScript[]): BoundPart[] {
  return parts.map((part) => {
    const x = walk(base, part.a);
    if (!x) throw new Error("a path leads nowhere");
    return { ...part, x };
  });
}

/** What the bootstrap would have made of `script`: the host's record, or 0 when the host is stale. The script is taken out. */
function resolveScript(host: Element, script: Element): HostRecord | 0 {
  script.remove();
  try {
    const json = JSON.parse(script.textContent!) as HostScript;
    return json.s === fnv1a(tagsOf(host).join()) ? { ...json, p: bind(host, json.p) } : 0;
  } catch {
    return 0;
  }
}

/**
 * The record of `host`: the registry's, or what its own script says, read now (a page without the bootstrap), or undefined
 * when no server drew the host.
 */
export function recordOf(host: Element): HostRecord | 0 | undefined {
  if (abandoned.has(host)) return 0;
  const known = registry().get(host);
  if (known !== undefined) return known;
  const last = host.lastElementChild;
  if (last?.localName !== "script" || last.getAttribute("type") !== TYPE) return undefined;
  const record = resolveScript(host, last);
  registry().set(host, record);
  return record;
}

/** Called as a host connects: without the bootstrap its script is read before anything of the host changes. */
export function resolveHost(host: Element): void {
  if (config) recordOf(host);
}

/** The text a gap holds, as the nodes the parser made of it, and where the unsplit part of it starts. */
interface Gap {
  text: Text | null;
  start: number;
}

/** The text node at the end of the gap before `children[g]` of `node`, or null when the gap is empty. */
function textBefore(node: Element | ShadowRoot, g: number): Text | null {
  const next = node.children[g];
  const text = next ? next.previousSibling : node.lastChild;
  return text?.nodeType === 3 ? (text as Text) : null;
}

/** The markers made here: the template's hydration reads a part that is all of its element's content without markers, so
 * it takes these off (`unwrapResume`). */
const made = new WeakSet<Node>();

/** Whether `node` is a marker that `resumeContainer` made: the only markers a first render adopts a drawing by. */
export const isMade = (node: Node): boolean => made.has(node);

function comment(data: string): Comment {
  const node = document.createComment(data);
  made.add(node);
  return node;
}

/** A part that is all the content of `host` (compiled templates make it so) is drawn without markers: take off the ones made here around it. */
export function unwrapResume(host: Node): void {
  const first = host.firstChild;
  const last = host.lastChild;
  if (first && last && first !== last && made.has(first) && made.has(last)) {
    first.remove();
    last.remove();
  }
}

/** Markers around the text of a part, splitting the gap's node at the part's offset and length (never an earlier part's text). */
function markText(part: BoundPart, gap: Gap) {
  const { x, g = 0, f = 0, l } = part;
  let text: Text;
  if (gap.text) {
    const middle = f > gap.start ? gap.text.splitText(f - gap.start) : gap.text;
    gap.text = l !== undefined && l < middle.length ? middle.splitText(l) : null;
    gap.start = f + (l ?? middle.length);
    text = middle;
  } else {
    // The part holds no text, and nothing of its gap is left: its node is made between what comes before and after.
    text = document.createTextNode("");
    x.insertBefore(text, x.children[g] ?? null);
  }
  text.before(comment(START));
  text.after(comment(END));
}

/** The elements of a range: a repeat's items (of `w` elements, one by default), or the `m` elements of a conditional's branch as one. */
function itemsOf(part: BoundPart): Element[][] {
  const { x, r = 0, m = 0 } = part;
  if (part.k === KIND.conditional) return m ? [Array.from({ length: m }, (_, i) => x.children[r + i])] : [];
  const widths = ([] as number[]).concat(part.w ?? 1);
  let at = r;
  return Array.from({ length: m }, (_, i) => {
    const width = widths[i] ?? widths[0];
    const item = Array.from({ length: width }, (_, j) => x.children[at + j]);
    at += width;
    return item;
  });
}

/** Markers around a range, and around each item of a repeat; the parts inside the items are marked first. */
function markRange(part: BoundPart) {
  const items = itemsOf(part);
  if (!items.length) {
    const before = part.x.children[part.r ?? 0] ?? null;
    part.x.insertBefore(comment(START), before);
    part.x.insertBefore(comment(END), before);
    return;
  }
  if (items.some((item) => item.some((el) => !el))) throw new Error("an element of a range is not there");
  const wrap = (from: Element, to: Element) => {
    from.before(comment(START));
    to.after(comment(END));
  };
  // The range's markers first, so that each item's go inside them.
  wrap(items[0][0], items[items.length - 1].at(-1)!);
  for (const item of items) {
    if (part.q?.length) markParts(bind(item[0], part.q));
    if (part.k === KIND.repeat) wrap(item[0], item[item.length - 1]);
  }
}

/** Markers for each of the parts of a list, in document order. */
function markParts(parts: BoundPart[]) {
  const gaps = new Map<Node, Map<number, Gap>>();
  // Each gap's text node is found before any part is marked, which puts markers beside it.
  const gapOf = (part: BoundPart): Gap => {
    const g = part.g ?? 0;
    const byIndex = gaps.get(part.x) ?? gaps.set(part.x, new Map()).get(part.x)!;
    return byIndex.get(g) ?? byIndex.set(g, { text: textBefore(part.x, g), start: 0 }).get(g)!;
  };
  const texts = parts.filter((part) => part.k === KIND.text).map((part) => [part, gapOf(part)] as const);
  for (const part of parts) {
    if (part.k === KIND.text) markText(part, texts.find(([p]) => p === part)![1]);
    else if (part.k === KIND.repeat || part.k === KIND.conditional) markRange(part);
  }
}

/**
 * Called before an element's first render with the root it renders into (the host, or its shadow root): marks up what the
 * server drew from the host's record, or clears it when the host is stale. A host no server drew is left alone.
 */
export function resumeContainer(container: Element | ShadowRoot): void {
  if (!config || marked.has(container)) return;
  const host = hostOf(container);
  if (!host) return;
  const record = recordOf(host);
  if (record === undefined) return;
  marked.add(container);
  // A host the writer did not describe, and sent as it was given: the children are the host's parent's, and what a fresh
  // element would have. Nothing is marked and nothing cleared; it draws its own beside them (SSR-26).
  if (record !== 0 && record.u) return;
  try {
    if (record === 0 || record.v !== config.tables.v || config.tables.tags[record.c] !== host.localName) throw new Error("stale");
    markParts(record.p);
    container.insertBefore(comment(START), container.firstChild);
    container.append(comment(END));
  } catch {
    // A stale host, or nodes not where the script said: the host is drawn again, and nothing around it is touched. The hosts in
    // what is cleared will not render: what waits for them goes on.
    resumeLeaving([...container.childNodes]);
    container.replaceChildren();
  }
}

const marked = new WeakSet<Node>();

/** Hosts a wake gave up on: if their element renders after all, it draws again instead of adopting. */
const abandoned = new WeakSet<Element>();

/** A wake gives up on `host` (its module did not load, or it did not render in time): it is not asleep any more, so no event wakes it again. */
export function abandon(host: Element): void {
  registry().delete(host);
  abandoned.add(host);
}

/** Called when `host`'s setup failed: it leaves the registry, and what waits for it goes on. It is given up on, not forgotten:
 * the server did draw it, so the host that holds it still sees a drawing there (server_slots.ts). */
export function resumeFailed(host: Element): void {
  if (config && registry().has(host)) {
    abandon(host);
    awake.get(host)?.();
  }
}

/** Called as a mismatch clears what a server drew: the hosts in `nodes` will not render, so they are given up on and what waits for them goes on. */
export function resumeLeaving(nodes: Node[]): void {
  for (const node of nodes) {
    if (!(node instanceof Element)) continue;
    if (registry().has(node)) {
      abandon(node);
      awake.get(node)?.();
    }
    resumeLeaving([...(node.shadowRoot?.children ?? []), ...node.children]);
  }
}

/** Called when the first render of `container` has taken over the drawing: the host leaves the registry, and what waits for it goes on. */
export function resumeAwake(container: Element | ShadowRoot): void {
  const host = hostOf(container);
  if (host && registry().delete(host)) awake.get(host)?.();
}

/** The host a root belongs to: the element itself, or a shadow root's; a fragment has none. */
const hostOf = (container: Element | ShadowRoot): Element | undefined =>
  container instanceof Element ? container : (container as ShadowRoot).host;

/** What waits for a host to be awake, by host: called by `resumeAwake`. */
export const awake = new WeakMap<Element, () => void>();
