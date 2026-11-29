import { pauseTracking, resumeTracking } from "./reactivity.ts";
/** Re-renders are batched in a microtask. */

/** Something that updates itself and keeps its own flag against being queued twice. */
export interface Flushable {
  flush(): void;
}

let queue: (Flushable | (() => void))[] = [];
const queued = new Set<() => void>();
let scheduled: Promise<void> | null = null;

export function scheduleRender(job: () => void) {
  if (queued.has(job)) return;
  queued.add(job);
  queue.push(job);
  if (!scheduled) scheduled = Promise.resolve().then(run);
}

/** Queue a template part: it is cheaper than a function, and the part dedupes itself. */
export function scheduleFlush(part: Flushable) {
  queue.push(part);
  if (!scheduled) scheduled = Promise.resolve().then(run);
}

/** What an element does as its render commits, before `rendered()`: fill its slots (slots.ts). */
export const COMMIT = Symbol.for("earkeep.commit");

/** How an element calls its `rendered()`: with what its `render` was handed. */
export const RENDERED = Symbol.for("earkeep.rendered");

type Drawn = { rendered?(): void; [COMMIT]?(): void; [RENDERED]?(): void };

/** Hosts drawn in the run under way, whose `rendered()` comes once it is done. */
const drawn = new Set<Drawn>();
let running = false;

/** A host's template committed (a whole render, or one part of it): its
 * `rendered()` runs once the run under way is done, or now outside one. */

export function noteRendered(host: unknown) {
  const h = host as Drawn | null;
  if (!h || (typeof h.rendered !== "function" && typeof h[COMMIT] !== "function")) return;
  if (running) drawn.add(h);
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

function run() {
  running = true;
  try {
    drain();
  } finally {
    running = false;
  }
  // Last, so each sees the whole run's DOM; what they change runs again.
  while (drawn.size) {
    const hosts = [...drawn];
    drawn.clear();
    for (const host of hosts) callRendered(host);
    if (queue.length) {
      running = true;
      try {
        drain();
      } finally {
        running = false;
      }
    }
  }
  scheduled = null;
}

function drain() {
  while (queue.length) {
    const jobs = queue;
    queue = [];
    queued.clear();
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
 * Run pending updates now. Event handlers end with this: the DOM then changes while the browser still
 * handles the input event, which it renders right away, as React does for discrete events.
 */
export function flushNow() {
  if (queue.length) run();
}

/** Wait until there are no pending re-renders. */
export async function flushRenders(): Promise<void> {
  while (scheduled) await scheduled;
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

/** Report an error the way the platform reports errors from custom element callbacks. */
export function reportError(error: unknown, element: Element | null = currentElement) {
  const target = globalThis as unknown as Window;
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
