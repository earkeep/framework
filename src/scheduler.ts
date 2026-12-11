import { effectsPending, pauseTracking, resumeTracking, runEffects } from "./reactivity.ts";
import { COMMIT, RENDERED, queueOf, type Drawn, type Flushable, type Queue } from "./queue.ts";
import { reportError } from "./errors.ts";
/** Effects and re-renders are queued and run in a microtask. */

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
