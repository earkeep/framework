/**
 * The runtime of a resumable page: what the head bootstrap imports on the first event that reaches a sleeping host (SSR-28).
 * A build's runtime entry configures resuming (`configureResume`) and exports `wake`; nothing else of the framework loads
 * until then.
 *
 * `wake(event, path)` loads the module of each sleeping host on the event's path, waits until each has rendered (taken over
 * its drawing), and then dispatches the event again at its target, once, for the handlers that did not exist when it was
 * dispatched. Events wait their turn, so they replay in the order they happened.
 *
 * A host that does not wait for an event says so with a `wake` attribute (SSR-34): `load` wakes it as the runtime loads
 * (the runtime is a module script then), `idle` when the browser is idle, `visible` when it first scrolls into view;
 * `interaction`, or no attribute, is the event wake above. `wakeSleepers` does it, for the hosts in the document's own tree.
 */
import { reportError } from "../errors.ts";
import { awake, registry, resumeConfig } from "./client.ts";

export { configureResume } from "./client.ts";
export { defineTables } from "./wire.ts";

/** The longest a replay waits for a host's module and first render. */
const PATIENCE = 10_000;

const waking = new WeakMap<Element, Promise<void>>();

/** Loads the module of a sleeping host (once), and resolves when the host has rendered, or when it will not. */
function ready(host: Element): Promise<void> {
  let promise = waking.get(host);
  if (!promise) {
    promise = new Promise<void>((done) => {
      const timer = setTimeout(() => giveUp(), PATIENCE);
      const resolve = () => {
        clearTimeout(timer);
        done();
      };
      // What gives up leaves the registry, or the replay of the event would wake it again, for ever (the bootstrap hears it).
      const giveUp = () => {
        registry().delete(host);
        resolve();
      };
      awake.set(host, resolve);
      const load = resumeConfig()?.load;
      // A defined element renders, and so adopts its drawing, on its own; one nothing can load never will.
      if (customElements.get(host.localName)) return resolve();
      if (!load) return giveUp();
      Promise.resolve(load(host.localName)).catch((error) => {
        reportError(error, host);
        giveUp();
      });
    });
    waking.set(host, promise);
  }
  return promise;
}

async function replay(event: Event, path: EventTarget[]) {
  await Promise.all(path.filter((node): node is Element => node instanceof Element && registry().has(node)).map(ready));
  const target = path[0];
  if (!(target instanceof Node) || !target.isConnected) return;
  // An event of the same type and with the same properties, which is not the event itself: that one is over.
  const again = new (event.constructor as new (type: string, init: Event) => Event)(event.type, event);
  // The click's default action (a checkbox, a submit, a link) was done when the user clicked: the replay is for the handlers.
  const keep = (e: Event) => e.preventDefault();
  if (event.type === "click") window.addEventListener("click", keep, true);
  target.dispatchEvent(again);
  window.removeEventListener("click", keep, true);
}

let turn: Promise<void> = Promise.resolve();

/** Called by the bootstrap with an event that reached sleeping hosts, and the path it took (empty once it has been dispatched). */
export function wake(event: Event, path: EventTarget[]): Promise<void> {
  return (turn = turn.then(() => replay(event, path)).catch((error) => reportError(error, null)));
}

const scheduled = new WeakSet<Element>();

/** Wakes the host `wake` attribute names a time for, when it comes. */
function schedule(host: Element, mode: string) {
  if (mode === "load") void ready(host);
  else if (mode === "idle") {
    const run = () => void ready(host);
    if (typeof requestIdleCallback === "function") requestIdleCallback(run);
    else setTimeout(run, 200);
  } else if (mode === "visible") {
    // One observer for the page: a host leaves it when it has been seen.
    visible ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        visible!.unobserve(entry.target);
        void ready(entry.target);
      }
    });
    visible.observe(host);
  }
}

let visible: IntersectionObserver | undefined;

/** The elements under `root` with a `wake` attribute, the ones in open shadow roots too. */
function* withWake(root: ParentNode): Generator<Element> {
  for (const el of root.querySelectorAll("*")) {
    if (el.hasAttribute("wake")) yield el;
    if (el.shadowRoot) yield* withWake(el.shadowRoot);
  }
}

/** Starts the waking of every sleeping host under `root` that is to wake by itself (once for each host). */
export function wakeSleepers(root: ParentNode = document) {
  for (const host of withWake(root)) {
    if (scheduled.has(host) || !registry().has(host)) continue;
    scheduled.add(host);
    schedule(host, host.getAttribute("wake")!);
  }
}

// The runtime is a module script for a page with such hosts, and the document may still be parsing. The build's entry
// configures resuming after this module has run, so the hosts wake after the entry has.
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => wakeSleepers(), { once: true });
else queueMicrotask(() => wakeSleepers());
