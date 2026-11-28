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

/** Report an error the way the platform reports errors from custom element callbacks. */
export function reportError(error: unknown) {
  const target = globalThis as unknown as Window;
  if (typeof target.dispatchEvent === "function" && typeof ErrorEvent === "function") {
    const event = new ErrorEvent("error", {
      error,
      message: error instanceof Error ? error.message : String(error),
      cancelable: true,
    });
    const unhandled = target.dispatchEvent(event);
    if (unhandled) console.error(error);
    return;
  }
  queueMicrotask(() => {
    throw error;
  });
}
