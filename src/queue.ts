import { RUN } from "./server_protocol.ts";

/** Something that updates itself and keeps its own flag against being queued twice. */
export interface Flushable {
  flush(): void;
}

export type Drawn = { rendered?(): void; [COMMIT]?(): void; [RENDERED]?(): void };

/** The pending re-renders of one document. */
export interface Queue {
  jobs: (Flushable | (() => void))[];
  queued: Set<() => void>;
  scheduled: Promise<void> | null;
  /** Hosts drawn in the run under way, whose `rendered()` comes once it is done. */
  drawn: Set<Drawn>;
  /** How its run enters the document's context (see RUN). */
  enter: ((run: () => void) => void) | null;
}

/**
 * A server rendering several pages at once in one process (src/ssr) gives each page its own document, which
 * runs code in that page's request through its RUN method (server_protocol.ts). Each document has its own queue,
 * and its runs go through it: so a page is always drawn in its own request (its `location`, its `document`), even
 * when what changed is state every page shares, changed outside any of them.
 */
export const newQueue = (doc: { [RUN]?: (run: () => void) => void } | null): Queue => ({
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
export function queueOf(node?: Node | null): Queue {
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

/** What an element does as its render commits, before `rendered()`: fill its slots (slots.ts). */
export const COMMIT = Symbol.for("earkeep.commit");

/** How an element calls its `rendered()`: with what its `render` was handed. */
export const RENDERED = Symbol.for("earkeep.rendered");
