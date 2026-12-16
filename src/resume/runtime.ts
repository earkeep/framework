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
 * event called, directly, with the original event. The event waits until every host it woke has rendered; then the capture listeners of all of them
 * are called (the window's, then the document's), the element handlers (the dispatch again), and the bubble listeners of all, as a client render
 * runs them, a bubble one only if the event got there on the way up (`event.r`, which the bootstrap sets). The dispatch again is marked with the
 * original (`REPLAY`): no listener of the document or window runs for it, and an element's listener only if the original did not reach it (the record
 * of `noteRun`), so that what a stop at the window kept from an awake listener runs in the replay, in order. An event the bootstrap stopped that way
 * (`k` 2) also has the awake hosts' global listeners called. A global listener that a later event reaches while an earlier event waits for its host is
 * held (`onHold`) and called by the later event's turn. Its `.prevent` is applied when the event reaches it, not held; an event a handler dispatches during these calls is not held behind the queue (`calling`). An event is called for after a task has passed, when its dispatch is over.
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
  globalHosts,
  globalListeners,
  heard,
  listens,
  onAdopted,
  onHold,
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

/** Where the event was stopped, for the calls of one event: the step it was in (0 the window's capture, 1 the document's, 2 the elements, 3 the document's
 * bubble, 4 the window's), since the others of that step still run, and whether it was an immediate stop, which ends the rest of the calls. The event's own stop
 * is over with its dispatch. */
interface Stop {
  at: number;
  immediate: boolean;
}

const ELEMENTS = 2;
/** Where the event got to on its way up, as the bootstrap's listeners of the bubble phase saw it (`r`: 1 the document, 2 the window). An event the bootstrap
 * never heard (a page without it) has no such record, and is taken to have got everywhere. */
const arrival = (event: Event) => {
  const { k, r = 0 } = event as { k?: number; r?: number };
  return k === undefined ? { document: true, window: true } : { document: !!(r & 1), window: !!(r & 2) };
};

/** The hosts in the order a client render attaches their listeners: shadow-including tree order, an outer host before the ones inside it (a host's shadow
 * tree before its light children). Only two or more are put in order, and only the hosts that are connected, which are all in the document's tree. */
function inTreeOrder(hosts: Element[]): Element[] {
  if (hosts.length < 2) return hosts;
  const rank = new Map<Node, number>();
  const visit = (node: Node) => {
    rank.set(node, rank.size);
    if (node instanceof Element && node.shadowRoot) visit(node.shadowRoot);
    node.childNodes.forEach(visit);
  };
  visit(document);
  return [...hosts].sort((a, b) => rank.get(a)! - rank.get(b)!);
}

/** The hosts a stop of the bootstrap's at the window's capture kept the event from although they are awake: it never reached their listeners, and the wake calls those. */
const awakeWithGlobals = (): Element[] =>
  [...globalHosts].filter((host): host is Element => host instanceof Element && host.isConnected && !registry().has(host));

async function replay(item: Item) {
  const { event, path, element } = item;
  const arrived = arrival(event);
  const stopped = (event as { k?: number }).k === 2;
  const wanted = inTreeOrder([...new Set([...item.globals, ...(stopped ? awakeWithGlobals() : [])])].filter((host) => host.isConnected));
  const state: Stop = { at: Infinity, immediate: false };
  // Every host the event woke has rendered (or been given up on) before any listener is called, so that the calls of one event go in the order of a client
  // render across all of them: the capture ones of every host, then the elements', then the bubble ones of every host.
  const settled = await settle(event, path, wanted);
  pending.delete(item);
  callGlobals(event, path, wanted, "capture", state);
  // A capture listener that stopped the event kept it from the elements, as in a client render. What the original did not reach (an awake element's
  // stop, a non-bubbling event) is not reached by the listeners of the bubble phase either.
  const none = { document: false, window: false };
  const all = { document: true, window: true };
  const via = !element ? all : state.at < ELEMENTS ? none : await redispatch(event, path, settled);
  callGlobals(event, path, wanted, "bubble", state, {
    document: arrived.document && via.document,
    window: arrived.window && via.window,
  });
}

/** Calls the listeners of `hosts` for `event` that are on the document or the window and in `phase`, in the order a client render runs them: the window's
 * capture first and its bubble last. Each is called with the original event, which reads as it did in its dispatch (`as`). A listener that stops the
 * event ends it for the next target, and for the elements when it was a capture. A listener of the bubble phase is called when the event reached its target
 * on the way up (`reached`). */
function callGlobals(
  event: Event,
  path: EventTarget[],
  hosts: Element[],
  phase: "capture" | "bubble",
  state: Stop,
  reached: { document: boolean; window: boolean } = { document: true, window: true },
) {
  const order = phase === "capture" ? (["window", "document"] as const) : (["document", "window"] as const);
  order.forEach((where, i) => {
    const current = where === "window" ? window : document;
    const step = phase === "capture" ? i : ELEMENTS + 1 + i;
    // What the dispatch again did not reach, or a stop at an earlier step on the way, is not called.
    if (!path.includes(current) || state.at < step || (phase === "bubble" && !reached[where])) return;
    for (const host of hosts) {
      for (const listener of [...(globalListeners.get(host) ?? [])]) {
        if (state.immediate) return;
        // One that the event reached itself (an awake host's, the ones a stop of the bootstrap's at the window did not keep it from) ran.
        if (
          listener.where === where &&
          listener.type === event.type &&
          listener.capture === (phase === "capture") &&
          !heard(listener.part, event)
        )
          as(event, path, current, phase, () => listener.call(event), host, state, step);
      }
    }
  });
}

/** Runs `call` with the event reading as it did while it was dispatched: `target`, `currentTarget`, `eventPhase` and `composedPath()` are cleared
 * once a dispatch is over (`target` and the path stay until the event ends only where no shadow tree is involved). They are put as they were
 * for the call alone, on the event itself, and taken off again. A handler that dispatches the event again (it may, the dispatch being over) finds it
 * as it really goes in that dispatch. */
function as(
  event: Event,
  path: EventTarget[],
  current: EventTarget,
  phase: "capture" | "bubble",
  call: () => void,
  host: Element,
  state: Stop,
  step: number,
) {
  const target = path.find((node) => !(node instanceof Node) || !(node.getRootNode() instanceof ShadowRoot))!;
  const values: Record<string, unknown> = {
    target,
    currentTarget: current,
    eventPhase: phase === "capture" ? 1 : target === current ? 2 : 3,
  };
  // A phase of 0 is an event that is not being dispatched: any other is a dispatch of this very event, whose own values are the ones to read.
  const real = (name: string) => Reflect.get(Event.prototype, name, event);
  const dispatching = () => real("eventPhase") !== 0;
  for (const [name, value] of Object.entries(values))
    Object.defineProperty(event, name, { configurable: true, get: () => (dispatching() ? real(name) : value) });
  Object.defineProperty(event, "composedPath", {
    configurable: true,
    value: () => (dispatching() ? Event.prototype.composedPath.call(event) : [...path]),
  });
  // The dispatch is over, so a stop is the call's own (`state`); in a dispatch of this very event it is that dispatch's too.
  for (const name of ["stopPropagation", "stopImmediatePropagation"] as const) {
    Object.defineProperty(event, name, {
      configurable: true,
      value: () => {
        state.at = Math.min(state.at, step);
        state.immediate ||= name === "stopImmediatePropagation";
        Event.prototype[name].call(event);
      },
    });
  }
  calling++;
  try {
    call();
  } catch (error) {
    reportError(error, host);
  } finally {
    calling--;
    for (const name of [...Object.keys(values), "composedPath", "stopPropagation", "stopImmediatePropagation"])
      delete (event as unknown as Record<string, unknown>)[name];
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
  // Marked with the original: the listeners of an element that it reached ran, and do not take the replay for another event.
  (again as { [REPLAY]?: Event })[REPLAY] = event;
  // The bootstrap hears the dispatch again as it hears any event, and must not take it for another (`k` stops its capture listener, `v` its bubble one).
  Object.assign(again, { k: (event as { k?: number }).k ?? 1, v: 1 });
  reached.document = reached.window = false;
  // A stop in the template's own walk at the document (a `.stop`, a handler's) keeps the document's listeners of the template from it, as it does in a client render.
  const markDocument = () => void (reached.document = !again.cancelBubble);
  const markWindow = () => void (reached.window = true);
  document.addEventListener(event.type, markDocument);
  window.addEventListener(event.type, markWindow);
  calling++;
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
    calling--;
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

/** Resolves once the event's dispatch is over. A visitor's own event runs the microtasks between its listeners, so a wake may be asked for while the bootstrap's
 * listener of the bubble phase has yet to hear the event: a task is waited for (a message, which a page's timers do not stand in for) until it has. */
async function dispatched(event: Event): Promise<void> {
  while (Reflect.get(Event.prototype, "eventPhase", event) !== 0) {
    await new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(0);
    });
  }
}

let turn: Promise<void> = Promise.resolve();

/** The events that come in bursts: one that waits for its turn with nothing but global listeners to call is left out when the next one, of its type,
 * is queued for the same hosts, so that a long wait does not call a handler for each of a thousand `mousemove`s: the events that come while the
 * module loads are one call, for the last. Hosts that differ are another burst (a scroll of the document and one of the window do not reach the same). */
const CONTINUOUS = new Set(["mousemove", "pointermove", "touchmove", "scroll", "resize", "wheel", "drag", "dragover"]);

/** The events waiting for their turn, in order, until the dispatch they were asked for is over. */
let waiting: Item[] = [];

/** The events whose listeners have yet to be called, from the first call for them until their hosts have rendered: a global listener of one of those hosts
 * that a later event reaches waits for them (`onHold`), so that the later event cannot overtake the earlier one. */
const pending = new Set<Item>();

/** The events being waited for, or being called: a second dispatch of the very event (a handler may, once its dispatch is over) does not wake its hosts again. */
const active = new WeakSet<Event>();

/** Whether a call for an event is running now (a global listener, or the dispatch again): an event a handler dispatches then happened in the middle of it, before
 * every event queued after it, and the listeners it reaches are called there and then, as a client render does, not held behind those. */
let calling = 0;

onHold((host, event) => {
  if (calling) return false;
  // An event being called for already (a handler dispatched it again) is not waited for again: its listener runs now.
  if (active.has(event) && !waiting.some((item) => item.event === event)) return false;
  if (![...pending].some((item) => item.event !== event && item.globals.includes(host as Element))) return false;
  void wake(event, event.composedPath(), [host as Element], false);
  return true;
});

/**
 * Called by the bootstrap with an event that reached sleeping hosts, and the path it took (empty once it has been dispatched). `globals`
 * are the hosts with a listener on the document or the window that the event reached, and `element` is whether a host on the path
 * slept (it is when left out: the event is dispatched again at its target). The bootstrap may call it more than once for an event, once its capture
 * phase and again on its way up: what comes while the event waits for its turn joins it, and its turn is not before the dispatch is over. An event that
 * is being called for already (its hosts are woken) is not asked for again.
 */
export function wake(event: Event, path: EventTarget[], globals: Element[] = [], element = true): Promise<void> {
  const joined = waiting.find((one) => one.event === event);
  if (joined) {
    for (const host of globals) if (!joined.globals.includes(host)) joined.globals.push(host);
    joined.element ||= element;
    return turn;
  }
  if (active.has(event)) return turn;
  const item: Item = { event, path, globals: [...globals], element };
  // Only the event just before it in the queue is left out: one with something else between keeps its place in the order.
  const queued = waiting.at(-1);
  if (queued && !element && !queued.element && CONTINUOUS.has(event.type) && queued.event.type === event.type) {
    const same = queued.globals.length === globals.length && queued.globals.every((host, i) => host === globals[i]);
    if (same) queued.dropped = true;
  }
  waiting.push(item);
  pending.add(item);
  active.add(event);
  return (turn = turn
    .then(async () => {
      // What the bootstrap saw of the event on its way up is all there is to know once its dispatch is over.
      await dispatched(event);
      waiting = waiting.filter((one) => one !== item);
      if (!item.dropped) return await replay(item);
    })
    .catch((error) => reportError(error, null))
    .finally(() => {
      pending.delete(item);
      active.delete(event);
    }));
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
