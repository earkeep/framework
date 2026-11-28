/** Re-renders are batched in a microtask. */

const queue = new Set<() => void>();
let scheduled: Promise<void> | null = null;

export function scheduleRender(job: () => void) {
  queue.add(job);
  if (!scheduled) scheduled = Promise.resolve().then(run);
}

function run() {
  while (queue.size) {
    const jobs = [...queue];
    queue.clear();
    for (const job of jobs) {
      try {
        job();
      } catch (error) {
        reportError(error);
      }
    }
  }
  scheduled = null;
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
