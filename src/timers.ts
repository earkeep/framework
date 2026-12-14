/** `fn` every `ms` until `signal` aborts. An already aborted signal starts nothing. */
export function every(ms: number, fn: () => void, signal: AbortSignal): void {
  if (signal.aborted) return;
  const id = setInterval(fn, ms);
  signal.addEventListener("abort", () => clearInterval(id), { once: true });
}

/** `fn` once after `ms`, unless `signal` aborts first. An already aborted signal starts nothing. */
export function after(ms: number, fn: () => void, signal: AbortSignal): void {
  if (signal.aborted) return;
  const cancel = () => clearTimeout(id);
  const id = setTimeout(() => {
    signal.removeEventListener("abort", cancel);
    fn();
  }, ms);
  signal.addEventListener("abort", cancel, { once: true });
}
