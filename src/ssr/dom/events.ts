/**
 * Event targets for the server DOM. Events are the runtime's own (`Event`, `CustomEvent`, and whatever the
 * app's classes extend): a dispatch here sets their `target`, `currentTarget`, `eventPhase` and
 * `composedPath()` as own properties, and hears `stopPropagation()` by wrapping it on the instance.
 */

type Callback = ((event: Event) => unknown) | { handleEvent(event: Event): unknown };

interface Listener {
  callback: Callback;
  capture: boolean;
  once: boolean;
  removed: boolean;
}

export type ListenerOptions = boolean | { capture?: boolean; once?: boolean; passive?: boolean; signal?: AbortSignal };

/** The next target up an event's path. */
export const PARENT = Symbol("earkeep.ssr.parent");
/** The target as `currentTarget` sees it: an event from a shadow tree seems to come from its host. */
export const RETARGET = Symbol("earkeep.ssr.retarget");

/** Where an exception thrown by a listener goes. Set by the window. */
export const reporting: { report(error: unknown, target: EventTargetImpl): void } = {
  report: (error) => console.error(error),
};

const NONE = 0;
const CAPTURING = 1;
const AT_TARGET = 2;
const BUBBLING = 3;

let invoke: (target: EventTargetImpl, event: Event, phase: number, state: { stopNow: boolean }) => void;

export class EventTargetImpl {
  #listeners: Map<string, Listener[]> | null = null;

  addEventListener(type: string, callback: Callback | null, options?: ListenerOptions): void {
    if (!callback) return;
    const capture = typeof options === "boolean" ? options : !!options?.capture;
    const once = typeof options === "object" && !!options.once;
    const signal = typeof options === "object" ? options.signal : undefined;
    if (signal?.aborted) return;
    const listeners = (this.#listeners ??= new Map());
    let list = listeners.get(type);
    if (!list) listeners.set(type, (list = []));
    if (list.some((l: Listener) => l.callback === callback && l.capture === capture)) return;
    list.push({ callback, capture, once, removed: false });
    signal?.addEventListener("abort", () => this.removeEventListener(type, callback, { capture }), { once: true });
  }

  removeEventListener(type: string, callback: Callback | null, options?: ListenerOptions): void {
    const list = this.#listeners?.get(type);
    if (!list) return;
    const capture = typeof options === "boolean" ? options : !!options?.capture;
    const i = list.findIndex((l) => l.callback === callback && l.capture === capture);
    if (i < 0) return;
    list[i].removed = true;
    list.splice(i, 1);
  }

  dispatchEvent(event: Event): boolean {
    return dispatch(this, event);
  }

  /** The next target up the path of `event`. */
  [PARENT](_event: Event): EventTargetImpl | null {
    return null;
  }

  [RETARGET](target: EventTargetImpl): EventTargetImpl {
    return target;
  }

  /** Call this target's listeners for one phase, until one stops the event at once. */
  #invoke(event: Event, phase: number, state: { stopNow: boolean }): void {
    const list = this.#listeners?.get(event.type);
    if (!list) return;
    for (const listener of [...list]) {
      if (listener.removed) continue;
      if ((phase === CAPTURING && !listener.capture) || (phase === BUBBLING && listener.capture)) continue;
      if (listener.once) this.removeEventListener(event.type, listener.callback, { capture: listener.capture });
      try {
        if (typeof listener.callback === "function") listener.callback.call(this, event);
        else listener.callback.handleEvent(event);
      } catch (error) {
        reporting.report(error, this);
      }
      if (state.stopNow) return;
    }
  }

  static {
    invoke = (target, event, phase, state) => target.#invoke(event, phase, state);
  }
}

const define = (event: Event, key: string, value: unknown) =>
  Object.defineProperty(event, key, { value, configurable: true, writable: true });

function dispatch(target: EventTargetImpl, event: Event): boolean {
  const path: EventTargetImpl[] = [];
  for (let t: EventTargetImpl | null = target; t; t = t[PARENT](event)) path.push(t);
  const state = { stop: false, stopNow: false };
  const { stopPropagation, stopImmediatePropagation } = event;
  define(event, "stopPropagation", () => {
    state.stop = true;
    stopPropagation.call(event);
  });
  define(event, "stopImmediatePropagation", () => {
    state.stop = state.stopNow = true;
    stopImmediatePropagation.call(event);
  });
  define(event, "composedPath", () => [...path]);
  const at = (node: EventTargetImpl, phase: number) => {
    define(event, "target", node[RETARGET](target));
    define(event, "currentTarget", node);
    define(event, "eventPhase", phase);
    invoke(node, event, phase, state);
  };
  for (let i = path.length - 1; i > 0 && !state.stop; i--) at(path[i], CAPTURING);
  if (!state.stop) at(path[0], AT_TARGET);
  if (event.bubbles) for (let i = 1; i < path.length && !state.stop; i++) at(path[i], BUBBLING);
  define(event, "target", target);
  define(event, "currentTarget", null);
  define(event, "eventPhase", NONE);
  define(event, "composedPath", () => []);
  return !event.defaultPrevented;
}
