/**
 * The runtime of a resumable page: what the head bootstrap imports on the first event that reaches a sleeping host (SSR-28).
 * A build's runtime entry configures resuming (`configureResume`) and exports `wake`; nothing else of the framework loads
 * until then.
 *
 * `wake(event, path, globals, element)` loads the module of each sleeping host on the event's path, waits until each has rendered (taken over
 * its drawing), and then dispatches the event again at its target, once, for the handlers that did not exist when it was
 * dispatched. Events wait their turn, so they replay in the order they happened.
 *
 * A host's `@document:` and `@window:` listeners are not on the event's path, and a dispatch again would run every other listener of the page
 * a second time: the hosts the bootstrap says slept through such an event (`globals`) are woken too, and each has only the listeners of the
 * event called, directly, with the original event: the capture ones before the element handlers, the others after them, the window's last, as a client render
 * runs them. The dispatch again is marked, so that no listener of the document or window runs for it (`REPLAY`).
 *
 * A host that does not wait for an event says so with a `wake` attribute (SSR-34): `load` wakes it as the runtime loads
 * (the runtime is a module script then), `idle` when the browser is idle, `visible` when it first scrolls into view;
 * `interaction`, or no attribute, is the event wake above. `wakeSleepers` does it, for the hosts in the document's own tree.
 */
import { reportError } from "../errors.ts";
import {
  REPLAY,
  abandon,
  awake,
  globalListeners,
  listens,
  onAdopted,
  recordOf,
  registry,
  resumeConfig,
  type HostRecord,
} from "./client.ts";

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

/** A queued event: what the bootstrap handed `wake`. */
interface Item {
  event: Event;
  path: EventTarget[];
  /** The hosts that slept through an event that reached the document or the window, and listen for it there. */
  globals: Element[];
  /** Whether a host on the path slept (the event is dispatched again at its target for their handlers). */
  element: boolean;
  /** Left out: a later event of the same kind took its place. */
  dropped?: true;
}

async function replay({ event, path, globals, element }: Item) {
  const wanted = globals.filter((host) => host.isConnected);
  const settled = await settle(event, element ? path : [], wanted);
  callGlobals(event, path, wanted, "capture");
  // A capture listener that stopped the event kept it from the elements, as in a client render.
  const reached = element && !event.cancelBubble ? await redispatch(event, path, settled) : { document: !element, window: !element };
  callGlobals(event, path, wanted, "bubble", reached);
}

/** Calls the listeners of `hosts` for `event` that are on the document or the window and in `phase`, in the order a client render runs them: the window's
 * capture first and its bubble last. Each is called with the original event, which reads as it did in its dispatch (`as`). A listener that stops the
 * event ends it for the next target, and for the elements when it was a capture. */
function callGlobals(
  event: Event,
  path: EventTarget[],
  hosts: Element[],
  phase: "capture" | "bubble",
  reached: { document: boolean; window: boolean } = { document: true, window: true },
) {
  const order = phase === "capture" ? (["window", "document"] as const) : (["document", "window"] as const);
  for (const where of order) {
    const current = where === "window" ? window : document;
    // The dispatch again may have been stopped on its way up (an element's handler, or a `.stop`): what it did not reach is not called.
    if (!path.includes(current) || event.cancelBubble || (phase === "bubble" && !reached[where])) continue;
    for (const host of hosts) {
      for (const listener of [...(globalListeners.get(host) ?? [])]) {
        if (listener.where === where && listener.type === event.type && listener.capture === (phase === "capture"))
          as(event, path, current, phase, () => listener.call(event), host);
      }
    }
  }
}

/** Runs `call` with the event reading as it did while it was dispatched: `target`, `currentTarget`, `eventPhase` and `composedPath()` are cleared
 * once a dispatch is over (`target` and the path stay until the event ends only where no shadow tree is involved). They are put as they were
 * for the call alone, on the event itself, and taken off again. */
function as(event: Event, path: EventTarget[], current: EventTarget, phase: "capture" | "bubble", call: () => void, host: Element) {
  const target = path.find((node) => !(node instanceof Node) || !(node.getRootNode() instanceof ShadowRoot))!;
  const values: Record<string, unknown> = {
    target,
    currentTarget: current,
    eventPhase: phase === "capture" ? 1 : target === current ? 2 : 3,
    composedPath: () => [...path],
  };
  for (const [name, value] of Object.entries(values)) Object.defineProperty(event, name, { configurable: true, value });
  try {
    call();
  } catch (error) {
    reportError(error, host);
  } finally {
    for (const name of Object.keys(values)) delete (event as unknown as Record<string, unknown>)[name];
  }
}

/** What waking the hosts of an event found out. */
interface Settled {
  hosts: Element[];
  /** The event came from inside a closed shadow root, and cannot be dispatched again where it was. */
  closedBefore: boolean;
}

/** Loads the sleeping hosts the event concerns, those on its `path` that it wakes and the `globals`, and waits until each has rendered or been given up on. */
async function settle(event: Event, path: EventTarget[], globals: Element[]): Promise<Settled> {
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
  await Promise.all([...hosts.filter((host) => host.isConnected), ...globals].map(ready));
  return { hosts, closedBefore };
}

/** Dispatches the event again at its target, for the handlers that were not there when it was dispatched. Answers whether it reached the document and
 * the window on its way up: a stop on the way (a `.stop`, a handler's own `stopPropagation()`) keeps it from their listeners, as in a client render. */
async function redispatch(
  event: Event,
  path: EventTarget[],
  { hosts, closedBefore }: Settled,
): Promise<{ document: boolean; window: boolean }> {
  // Each host is out of the registry now (it took over its drawing, or was given up on), so the bootstrap does not hear the replay.
  const target = path[0];
  // A stale closed host has no `o` in its record, but its element is loaded by now and says what it is.
  const hidden = closedBefore || (target instanceof Element && hosts.includes(target) && hasClosedRoot(target));
  const reached = { document: true, window: true };
  if (!(target instanceof Node) || !target.isConnected || hidden) return reached;
  // An event of the same type and with the same properties, which is not the event itself: that one is over.
  const again = new (event.constructor as new (type: string, init: Event) => Event)(event.type, event);
  (again as { [REPLAY]?: true })[REPLAY] = true;
  reached.document = reached.window = false;
  // A stop in the template's own walk at the document (a `.stop`, a handler's) keeps the document's listeners of the template from it, as it does in a client render.
  const markDocument = () => void (reached.document = !again.cancelBubble);
  const markWindow = () => void (reached.window = true);
  document.addEventListener(event.type, markDocument);
  window.addEventListener(event.type, markWindow);
  try {
    if (event.type !== "click") return (void target.dispatchEvent(again), reached);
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
    return reached;
  } finally {
    document.removeEventListener(event.type, markDocument);
    window.removeEventListener(event.type, markWindow);
  }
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

/** The events that come in bursts: one that waits for its turn with nothing but global listeners to call is left out when the next one, of its type,
 * is queued for the same hosts, so that a long wait does not call a handler for each of a thousand `mousemove`s: the events that come while the
 * module loads are one call, for the last. Hosts that differ are another burst (a scroll of the document and one of the window do not reach the same). */
const CONTINUOUS = new Set(["mousemove", "pointermove", "touchmove", "scroll", "resize", "wheel", "drag", "dragover"]);

/** The events waiting for their turn, in order. */
let waiting: Item[] = [];

/**
 * Called by the bootstrap with an event that reached sleeping hosts, and the path it took (empty once it has been dispatched). `globals`
 * are the hosts with a listener on the document or the window that the event reached, and `element` is whether a host on the path
 * slept (it is when left out: the event is dispatched again at its target).
 */
export function wake(event: Event, path: EventTarget[], globals: Element[] = [], element = true): Promise<void> {
  const item: Item = { event, path, globals, element };
  // Only the event just before it in the queue is left out: one with something else between keeps its place in the order.
  const queued = waiting.at(-1);
  if (queued && !element && !queued.element && CONTINUOUS.has(event.type) && queued.event.type === event.type) {
    const same = queued.globals.length === globals.length && queued.globals.every((host, i) => host === globals[i]);
    if (same) queued.dropped = true;
  }
  waiting.push(item);
  return (turn = turn
    .then(() => {
      waiting = waiting.filter((one) => one !== item);
      return item.dropped ? undefined : replay(item);
    })
    .catch((error) => reportError(error, null)));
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
