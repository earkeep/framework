/** The element being set up or rendered, for messages from the server renderer. */
let currentElement: Element | null = null;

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
