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
import { abandon, awake, listens, onAdopted, recordOf, registry, resumeConfig, type HostRecord } from "./client.ts";

export { configureResume } from "./client.ts";
export { defineTables } from "./wire.ts";

/** The longest a replay waits for a host's module and first render, unless the build says otherwise. */
const PATIENCE = 10_000;

/** The wake of each host that has begun: the replays and the wake attribute may both ask for it, and the one wait serves them all. */
const waking = new WeakMap<Element, Promise<void>>();

/** Loads the module of a sleeping host (once), and resolves when the host has rendered, or when it will not. */
function ready(host: Element): Promise<void> {
  // A host that has woken by itself (its module came with another) is no longer asleep: nothing is to be waited for.
  if (!registry().has(host)) return Promise.resolve();
  let promise = waking.get(host);
  if (!promise) {
    promise = new Promise<void>((done) => {
      const resolve = () => {
        clearTimeout(timer);
        done();
      };
      // What gives up leaves the registry, or the replay of the event would wake it again, for ever (the bootstrap hears it).
      const giveUp = () => {
        abandon(host);
        resolve();
      };
      const timer = setTimeout(giveUp, resumeConfig()?.patience ?? PATIENCE);
      awake.set(host, resolve);
      const load = resumeConfig()?.load;
      // A defined element renders, and so adopts its drawing, on its own (when its view model has loaded): it is waited for.
      if (customElements.get(host.localName)) return;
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

/** Whether the element's class gives it a closed shadow root. */
function hasClosedRoot(el: Element): boolean {
  const shadow = (customElements.get(el.localName) as { shadow?: boolean | ShadowRootInit } | undefined)?.shadow;
  return typeof shadow === "object" && shadow.mode === "closed";
}

async function replay(event: Event, path: EventTarget[]) {
  // An event inside a closed shadow root reaches the document with the host as its target: where it really was cannot be told, and a replay at the host would be another event.
  const closedBefore = path[0] instanceof Element && !!((registry().get(path[0]) as HostRecord | 0 | undefined) || undefined)?.o;
  // The sleeping hosts the event wakes: one of the build's own events wakes only those that bind it (the bootstrap's test).
  const hosts = path.filter(
    (node): node is Element => node instanceof Element && registry().has(node) && listens(registry().get(node)!, event.type),
  );
  // A host drawn again (stale, or sent as it was given) takes what is inside it with it: the hosts above the target wake first,
  // the outermost first, and one that has left the page by then is not waited for, whose event has no target either.
  const drawnAgain = (host: Element) => {
    const record = registry().get(host)!;
    return record === 0 || !!record.u;
  };
  for (const host of hosts.filter(drawnAgain).reverse()) if (host.isConnected) await ready(host);
  await Promise.all(hosts.filter((host) => host.isConnected).map(ready));
  // Each host is out of the registry now (it took over its drawing, or was given up on), so the bootstrap does not hear the replay.
  const target = path[0];
  // A stale closed host has no `o` in its record, but its element is loaded by now and says what it is.
  const hidden = closedBefore || (target instanceof Element && hosts.includes(target) && hasClosedRoot(target));
  if (!(target instanceof Node) || !target.isConnected || hidden) return;
  // An event of the same type and with the same properties, which is not the event itself: that one is over.
  const again = new (event.constructor as new (type: string, init: Event) => Event)(event.type, event);
  if (event.type !== "click") return void target.dispatchEvent(again);
  // The click's default action (a checkbox, a submit, a link) was done when the user clicked: the replay is for the handlers,
  // and a control it would toggle again is put as it is for them to see, and as the user left it.
  const kept = control(target);
  const keep = (e: Event) => e.preventDefault();
  window.addEventListener("click", keep, true);
  // A click that was prevented did not toggle the control: it is as the visitor sees it.
  if (!event.defaultPrevented) kept?.flip();
  target.dispatchEvent(again);
  window.removeEventListener("click", keep, true);
  kept?.restore();
}

/** A checkbox or radio a click toggles: `flip` readies it for the toggle of the replayed click, `restore` puts it back as the visitor left it. */
function control(target: Node) {
  if (!(target instanceof HTMLInputElement) || (target.type !== "checkbox" && target.type !== "radio")) return null;
  const radios = (target.getRootNode() as ParentNode).querySelectorAll<HTMLInputElement>("input[type=radio]");
  const same = target.type === "radio" ? [...radios].filter((r) => r.name === target.name && r.form === target.form) : [target];
  const states = same.map((el) => [el, el.checked] as const);
  return {
    flip: () => void (target.checked = !target.checked),
    restore: () => void states.forEach(([el, checked]) => (el.checked = checked)),
  };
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

/** The hosts in a closed shadow root that a server drew (the bootstrap cannot open it, so its element reads them): their records are read, and the ones that wake by themselves are woken. */
onAdopted((root) => {
  const scripts = (parent: ParentNode): void => {
    for (const el of parent.querySelectorAll("*")) {
      if (el.localName === "script" && el.getAttribute("type") === "application/earkeep+json") recordOf(el.parentElement!);
      if (el.shadowRoot) scripts(el.shadowRoot);
    }
  };
  scripts(root);
  wakeSleepers(root);
});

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
