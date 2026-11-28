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

function run() {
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
  scheduled = null;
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
