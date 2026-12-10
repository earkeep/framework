import { effectsPending, pauseTracking, resumeTracking, runEffects } from "./reactivity.ts";
/** Effects and re-renders are queued and run in a microtask. */

/** Something that updates itself and keeps its own flag against being queued twice. */
export interface Flushable {
  flush(): void;
}

type Drawn = { rendered?(): void; [COMMIT]?(): void; [RENDERED]?(): void };

/** The pending re-renders of one document. */
interface Queue {
  jobs: (Flushable | (() => void))[];
  queued: Set<() => void>;
  scheduled: Promise<void> | null;
  /** Hosts drawn in the run under way, whose `rendered()` comes once it is done. */
  drawn: Set<Drawn>;
  /** How its run enters the document's context (see RUN). */
  enter: ((run: () => void) => void) | null;
}

/**
 * A server rendering several pages at once in one process (@earkeep/framework-ssr) gives each page its own
 * document, which runs code in that page's request with this method. Each document has its own queue, and its
 * runs go through it: so a page is always drawn in its own request (its `location`, its `document`), even when
 * what changed is state every page shares, changed outside any of them.
 */
const RUN = Symbol.for("earkeep.run");

const newQueue = (doc: { [RUN]?: (run: () => void) => void } | null): Queue => ({
  jobs: [],
  queued: new Set(),
  scheduled: null,
  drawn: new Set(),
  // Called without the document: an effect keeps it for good, and must not keep its page alive with it.
  enter: doc?.[RUN] ?? null,
});

/** For code with no document at all. */
const orphan = newQueue(null);
const queues = new WeakMap<object, Queue>();

/** The queue of the document `node` belongs to; without a node, the current document's. */
function queueOf(node?: Node | null): Queue {
  const doc = node ? (node.ownerDocument ?? node) : (globalThis as { document?: Document }).document;
  if (!doc) return orphan;
  let q = queues.get(doc);
  if (!q) queues.set(doc, (q = newQueue(doc as never)));
  return q;
}

/** How to run code in the current document's context (see RUN); null where there is none. */
export function currentEnter(): ((run: () => void) => void) | null {
  return queueOf().enter;
}

/** The queue whose run is under way. */
let active: Queue | null = null;

function schedule(q: Queue) {
  q.scheduled ??= Promise.resolve().then(() => (q.enter ? q.enter(() => run(q)) : run(q)));
}

/** Queue `job`, a render of `node`. */
export function scheduleRender(job: () => void, node?: Node | null) {
  const q = queueOf(node);
  if (q.queued.has(job)) return;
  q.queued.add(job);
  q.jobs.push(job);
  schedule(q);
}

/** Queue a template part, which draws `node`: it is cheaper than a function, and the part dedupes itself. */
export function scheduleFlush(part: Flushable, node?: Node | null) {
  const q = queueOf(node);
  q.jobs.push(part);
  schedule(q);
}

/** What an element does as its render commits, before `rendered()`: fill its slots (slots.ts). */
export const COMMIT = Symbol.for("earkeep.commit");

/** How an element calls its `rendered()`: with what its `render` was handed. */
export const RENDERED = Symbol.for("earkeep.rendered");

/** A host's template committed (a whole render, or one part of it): its
 * `rendered()` runs once the run under way is done, or now outside one. */

export function noteRendered(host: unknown) {
  const h = host as Drawn | null;
  if (!h || (typeof h.rendered !== "function" && typeof h[COMMIT] !== "function")) return;
  if (active) active.drawn.add(h);
  else callRendered(h);
}

function callRendered(host: Drawn) {
  const previous = pauseTracking();
  try {
    host[COMMIT]?.();
    if (host[RENDERED]) host[RENDERED]();
    else host.rendered?.();
  } catch (error) {
    reportError(error);
  } finally {
    resumeTracking(previous);
  }
}

function run(q: Queue) {
  const outer = active;
  try {
    runLoop(q, outer);
  } finally {
    // Even when a run threw: a queue left marked as scheduled would never be scheduled again.
    q.scheduled = null;
  }
}

function runLoop(q: Queue, outer: Queue | null) {
  for (;;) {
    active = q;
    try {
      // Effects first: what they write is drawn in the same run.
      runEffects();
      drain(q);
    } finally {
      active = outer;
    }
    if (!q.drawn.size) break;
    // Last, so each sees the whole run's DOM; what they change runs again.
    const hosts = [...q.drawn];
    q.drawn.clear();
    for (const host of hosts) callRendered(host);
  }
}

function drain(q: Queue) {
  while (q.jobs.length) {
    const jobs = q.jobs;
    q.jobs = [];
    q.queued.clear();
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      try {
        if (typeof job === "function") job();
        else job.flush();
      } catch (error) {
        reportError(error);
      }
    }
  }
}

/**
 * Run queued effects and updates now. Event handlers end with this: the DOM then changes while the browser still
 * handles the input event, which it renders right away, as React does for discrete events.
 */
export function flushNow() {
  const q = queueOf();
  while (q.jobs.length || effectsPending()) run(q);
}

/**
 * Empty the queue: run every queued effect and update now, then once more after a microtask, for what that set
 * off (an awaited promise that settled, a component that loaded). The DOM is drawn when it returns; the promise
 * resolves once the follow-up is drawn too.
 */
export function flush(): Promise<void> {
  flushNow();
  return Promise.resolve().then(flushNow);
}

/** Wait until there are no pending effects or re-renders, each run going through the document's own context. */
export async function flushRenders(): Promise<void> {
  const q = queueOf();
  for (;;) {
    if (q.scheduled) await q.scheduled;
    else if (effectsPending()) schedule(q);
    else return;
  }
}

/** The element being set up or rendered, for messages from the server renderer. */
export let currentElement: Element | null = null;

export function withCurrentElement<T>(el: Element, fn: () => T): T {
  const previous = currentElement;
  currentElement = el;
  (globalThis as { __earkeepCurrent?: Element | null }).__earkeepCurrent = el;
  try {
    return fn();
  } finally {
    currentElement = previous;
    (globalThis as { __earkeepCurrent?: Element | null }).__earkeepCurrent = previous;
  }
}

/** Report an error the way the platform reports errors from custom element callbacks: at the element's window,
 * which on a server rendering several pages is its own page's. */
export function reportError(error: unknown, element: Element | null = currentElement) {
  const target = (element?.ownerDocument?.defaultView ?? (globalThis as { window?: Window }).window ?? globalThis) as Window;
  if (typeof target.dispatchEvent === "function" && typeof ErrorEvent === "function") {
    const event = new ErrorEvent("error", {
      error,
      message: error instanceof Error ? error.message : String(error),
      cancelable: true,
    });
    // The server renderer logs the element path.
    if (element) Object.defineProperty(event, "earkeepElement", { value: element });
    const unhandled = target.dispatchEvent(event);
    if (unhandled) console.error(error);
    return;
  }
  queueMicrotask(() => {
    throw error;
  });
}
