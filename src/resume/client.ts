/**
 * What a resumable page's elements do with the server's drawing (SSR-26, SSR-28): a host's record (from the head
 * bootstrap's registry, or read lazily from the host's script when there is none) says where its dynamic parts are, and
 * the first render adopts the drawing in place instead of building it again.
 *
 * The record's parts hold the nodes their paths led to, so no path is read again but inside a range, whose parts are found
 * from the range's container and the indexes the script holds. Before the first render the drawing is given the comment
 * markers the template's hydration walks (`serverDrawn` calls `resumeContainer`): every position the record gives (a text's
 * edges, a range's, an item's) is found first, a text node split where one falls inside it, and then the markers are put
 * in, so that the order the parts are read in never matters. The hydration then adopts those nodes and checks them against
 * the template as it always has; what does not match is drawn again, as a stale host is.
 *
 * It is inert until `configureResume` is called (the runtime entry of a resumable build does), so a page of markers works
 * as before.
 */
import { END, START } from "../scan.ts";
import { EVENTS, fnv1a, KIND, type BuildTables, type HostScript, type ItemScript, type PartScript } from "./wire.ts";

/** A part of a record: the script's part with the node its path led to. */
export interface BoundPart extends PartScript {
  x: Element | ShadowRoot;
}

/** What the bootstrap, or the lazy read, makes of a host's script. */
export interface HostRecord extends HostScript {
  p: BoundPart[];
}

/** A `@document:` or `@window:` listener a host's template has attached: what a wake calls directly for an event that reached the document or the
 * window while the host slept (SSR-26). `call` is the listener as the part runs it (the handler, the modifiers that decide at the call, the render
 * that follows); `part` is what the record of what ran (`heard`) knows it by. */
export interface GlobalListener {
  where: "document" | "window";
  type: string;
  capture: boolean;
  part: object;
  call(event: Event): void;
}

/** The global listeners each host has attached now, in the order they were attached. */
export const globalListeners = new WeakMap<object, Set<GlobalListener>>();

/** The hosts that have a global listener now (`globalListeners` cannot be walked): a stop of the bootstrap's at the window's capture kept the event from the
 * awake ones too, and the wake calls them. */
export const globalHosts = new Set<object>();

/** Marks an event the runtime dispatched again at its target for the element handlers of the hosts it woke: its value is the original event. The global
 * listeners of the page leave it be (the original reached the awake ones and the woken ones are called directly), and so do the listeners of an element
 * that ran for the original (`heard`). */
export const REPLAY = Symbol.for("earkeep.replay");

/** The event a dispatch again stands for, or undefined for an event that is no replay. */
export const replayOf = (event: Event): Event | undefined => (event as { [REPLAY]?: Event })[REPLAY];

/** What ran for each event: the listeners (parts) whose handler the event reached, so that a replay leaves exactly those be, whatever the reason the
 * original did not reach the others (a stop of the bootstrap's at the window, a handler that was not set yet, a listener that was not there). */
const ran = new WeakMap<Event, Set<object>>();

/** Records that `listener` has been reached by `event` (the original, for a replay's). Does nothing on a page that does not resume. */
export function noteRun(listener: object, event: Event): void {
  if (!config) return;
  const seen = ran.get(event) ?? ran.set(event, new Set()).get(event)!;
  seen.add(listener);
}

/** What stopped the event once it had run: the listeners (parts) after whose handler the original was stopped, which a replay stops at again. */
const stops = new WeakMap<Event, Set<object>>();

/** Records that the event was stopped when `listener`'s handler returned. */
export function noteStop(listener: object, event: Event): void {
  if (!config || !event.cancelBubble) return;
  (stops.get(event) ?? stops.set(event, new Set()).get(event)!).add(listener);
}

/** Whether the original was stopped after `listener`'s handler ran. */
export const stoppedAt = (listener: object, event: Event): boolean => stops.get(event)?.has(listener) ?? false;

/** Whether `listener` was reached by `event`. */
export const heard = (listener: object, event: Event): boolean => ran.get(event)?.has(listener) ?? false;

/** Set by the runtime: whether a global listener of `host` that an event reaches now has to wait for an event heard before it, which a wake has yet to call
 * (the listener is then called by that wake's turn, after the earlier one). */
let holder: ((host: object, event: Event) => boolean) | null = null;
export function onHold(hold: (host: object, event: Event) => boolean): void {
  holder = hold;
}
export const holds = (host: object, event: Event): boolean => !!holder?.(host, event);

/** What runs when a host with a closed shadow root has taken over its drawing: the hosts inside the root, which no bootstrap saw, are read and woken. */
let adopted: ((root: ShadowRoot) => void) | null = null;
export function onAdopted(run: (root: ShadowRoot) => void): void {
  adopted = run;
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
function walk(base: Element | ShadowRoot, path: number[]): Element | ShadowRoot | undefined {
  let node: Element | ShadowRoot | undefined = base;
  for (const step of path) node = step < 0 ? ((node as Element | undefined)?.shadowRoot ?? undefined) : node?.children[step];
  return node;
}

/** The parts of a script with their nodes found from `base`. Throws when a path leads nowhere. */
function bind(base: Element | ShadowRoot, parts: PartScript[]): BoundPart[] {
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

/** The range a part is written inside (an item, a branch): the container it holds and where it starts there. */
interface Frame {
  x: Element | ShadowRoot;
  r: number;
  f: number;
}

/** Markers to put before a node of a container (the end of it when null), in the order they are made. */
interface Insertion {
  x: Element | ShadowRoot;
  before: Node | null;
  nodes: Node[];
}

type Container = Element | ShadowRoot;

/** A position as the writer wrote it, in the container's own terms: counted from the frame's start when it is the frame's container. */
function absolute(frame: Frame | null, x: Container, g: number, u: number): [number, number] {
  return frame && x === frame.x ? [frame.r + g, g === 0 ? frame.f + u : u] : [g, u];
}

/** The container a path leads to from a frame: its first step counts from the frame's first element. */
function locate(frame: Frame, path: number[]): Container {
  if (!path.length) return frame.x;
  let node: Element | undefined = frame.x.children[frame.r + path[0]];
  for (const step of path.slice(1)) node = node?.children[step];
  if (!node) throw new Error("a path leads nowhere");
  return node;
}

/** The `<tbody>`s the server made for rows written in a table, whose rows move up into the table once the markers are in (BLD-16). */
let unwrapping = new Set<Element>();

/** The gaps of the containers being planned, each with the node and the units a position was last found at. */
let cursors = new WeakMap<Container, Map<number, { n: Node | null; acc: number }>>();

/**
 * The node a position is just before: the first node of the gap from `u` units on, a text split there when the position is
 * inside it, or the element that ends the gap (null for the end of the container). A comment of the template is one unit.
 * Nothing is inserted yet, so the markers already made never count, and the order the parts are looked up in does not matter.
 */
function anchorAt(x: Container, g: number, u: number): Node | null {
  const next = x.children[g] ?? null;
  if (g > x.children.length) throw new Error("a gap is not there");
  // Where the last position in this gap was found, so that positions in document order (a long list of items) walk it once.
  const gaps = cursors.get(x) ?? cursors.set(x, new Map()).get(x)!;
  const last = gaps.get(g);
  const from = last && last.acc <= u ? last : { n: g ? x.children[g - 1].nextSibling : x.firstChild, acc: 0 };
  let acc = from.acc;
  const found = (n: Node | null) => (gaps.set(g, { n, acc: u }), n);
  for (let n = from.n; n && n !== next; n = n.nextSibling) {
    if (n.nodeType === 3) {
      const length = (n as Text).data.length;
      if (u < acc + length) return found(u === acc ? n : (n as Text).splitText(u - acc));
      acc += length;
    } else {
      if (u === acc) return found(n);
      acc++;
    }
  }
  if (u !== acc) throw new Error("a position is not there");
  return found(next);
}

/** The markers of a text part: around the text its position and length cover, which is made when the value is empty. */
function planText(part: ItemScript, x: Container, frame: Frame | null, plan: Insertion[]) {
  const [g, f] = absolute(frame, x, part.g ?? 0, part.f ?? 0);
  const from = anchorAt(x, g, f);
  // No length: the text runs to the end of its gap.
  const to = part.l === undefined ? (x.children[g] ?? null) : anchorAt(x, g, f + part.l);
  if (from === to) plan.push({ x, before: from, nodes: [comment(START), document.createTextNode(""), comment(END)] });
  else plan.push({ x, before: from, nodes: [comment(START)] }, { x, before: to, nodes: [comment(END)] });
}

/** The markers of a range, and of the parts inside it: a repeat's items (each a range of its own), a list's items, a branch's parts. */
function planRange(part: ItemScript, x: Container, frame: Frame | null, plan: Insertion[]) {
  const [g, f] = absolute(frame, x, part.r ?? 0, part.f ?? 0);
  if (part.b) unwrapping.add(x as Element);
  const compact = part.k === KIND.repeat && !part.i;
  const widths = ([] as number[]).concat(part.w ?? 1);
  const width = (j: number) => widths[j] ?? widths[0];
  const m = part.m ?? 0;
  const elements = compact ? Array.from({ length: m }, (_, j) => width(j)).reduce((a, b) => a + b, 0) : m;
  const from = anchorAt(x, g, f);
  plan.push({ x, before: from, nodes: [comment(START)] });
  if (compact) {
    let at = g;
    for (let j = 0; j < m; j++) {
      planRange({ k: KIND.conditional, m: width(j), q: part.q }, x, { x, r: at, f: j ? 0 : f }, plan);
      at += width(j);
    }
  } else if (part.i) {
    for (const item of part.i) planPart(item, x, frame, plan);
  } else {
    planParts(part.q ?? [], { x, r: g, f }, plan);
  }
  // After the parts inside, which are found first: an end past them is a step on, not a walk from the gap's start again.
  const to = anchorAt(x, g + elements, elements ? (part.l ?? 0) : f + (part.l ?? 0));
  plan.push({ x, before: to, nodes: [comment(END)] });
}

/** Whether a part of the script is one the markers are made for: a text or a range, not a binding of an element. */
const marks = (part: ItemScript): boolean => part.k === KIND.text || part.k >= KIND.repeat;

function planPart(part: ItemScript, x: Container, frame: Frame | null, plan: Insertion[]) {
  if (part.k === KIND.text) planText(part, x, frame, plan);
  else planRange(part, x, frame, plan);
}

function planParts(parts: PartScript[], frame: Frame, plan: Insertion[]) {
  for (const part of parts) if (marks(part)) planPart(part, locate(frame, part.a), frame, plan);
}

/** Markers for the parts of a host's record, in document order: every position is found before any marker is put in. */
function markParts(parts: BoundPart[]) {
  const plan: Insertion[] = [];
  cursors = new WeakMap();
  unwrapping = new Set();
  for (const part of parts) if (marks(part)) planPart(part, part.x, null, plan);
  for (const { x, before, nodes } of plan) for (const node of nodes) x.insertBefore(node, before);
  for (const body of unwrapping) body.replaceWith(...body.childNodes);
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
    // A closed root's parts are read against the root the element holds: the bootstrap could not open it.
    markParts(record.o ? bind(container, record.o) : record.p);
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

/** Whether an event of `type` wakes the host with `record` (the bootstrap's own test): a stale host, or one of the ten events, always, and one of
 * the build's own only a host whose template binds it (`t`). */
export function listens(record: HostRecord | 0, type: string): boolean {
  const n = [...EVENTS, ...(config?.tables.events ?? [])].indexOf(type);
  return !record || n < EVENTS.length || !!record.t?.includes(n);
}

/** The flags the bootstrap set on the nodes of `host`'s parts end with its sleep: the page is client rendered from here, and an
 * element's own listeners do what the modifiers say. */
function unflag(host: Element): void {
  const record = registry().get(host);
  if (!record) return;
  const names = [...EVENTS, ...(config?.tables.events ?? [])];
  for (const part of record.p) if (part.e) delete (part.x as unknown as Record<string, number>)["~" + names[part.n!]];
}

/** A wake gives up on `host` (its module did not load, or it did not render in time): it is not asleep any more, so no event wakes it again. */
export function abandon(host: Element): void {
  unflag(host);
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
  if (host) unflag(host);
  const record = host && registry().get(host);
  if (host && registry().delete(host)) awake.get(host)?.();
  if (record && record.o) adopted?.(container as ShadowRoot);
}

/** The host a root belongs to: the element itself, or a shadow root's; a fragment has none. */
const hostOf = (container: Element | ShadowRoot): Element | undefined =>
  container instanceof Element ? container : (container as ShadowRoot).host;

/** What waits for a host to be awake, by host: called by `resumeAwake`. */
export const awake = new WeakMap<Element, () => void>();
