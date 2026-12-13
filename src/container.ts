import { writeState } from "./server_render.ts";

export type Token<T = unknown> = string & { readonly __type?: T };

export const TOKEN = Symbol("earkeep.token");

export function tokenOf(target: unknown): string | undefined {
  if (typeof target === "string") return target;
  return (target as Record<symbol, string> | undefined)?.[TOKEN];
}

/** The request a view (or a service reaching up for one) dispatches to be answered by what is above it: an overlay,
 * a `provide()`, a story's host. */
export class InjectEvent<T = unknown> extends Event {
  static readonly type = "earkeep:inject" as const;
  instance?: T;
  /** Set instead of `instance` when the answer is still loading (its services files are being imported):
   * resolves with the instance, rejects when loading fails. */
  pending?: Promise<T>;
  /** Set by whoever answered; false means nothing provides the token. */
  handled = false;
  /** Called by the element when it no longer uses an instance built for it. */
  release?: () => void;
  /** Set when an overlay tried to build the instance and failed. */
  error?: unknown;

  constructor(
    readonly token: Token<T>,
    readonly requester: HTMLElement,
  ) {
    super(InjectEvent.type, { bubbles: true, composed: true });
  }

  /** Answer now, with the instance (no extra microtask), or later, with a promise of it. */
  answer(result: T | PromiseLike<T>): void {
    this.handled = true;
    if (isThenable(result)) this.pending = Promise.resolve(result);
    else this.instance = result;
  }
}

const isThenable = (v: unknown): v is PromiseLike<unknown> => typeof (v as PromiseLike<unknown> | null)?.then === "function";

/** Holders of instances (the overlays) that add their state to the snapshot. */
export const snapshotSources = new Set<(state: Record<string, unknown>) => void>();

/** Collect snapshot() of every live model, keyed by overlay path and token. */
export function writeSnapshots() {
  const state: Record<string, unknown> = {};
  for (const source of snapshotSources) source(state);
  writeState(state);
}
