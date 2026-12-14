import { currentEnter } from "./queue.ts";
import { reportError } from "./errors.ts";

/**
 * Reactivity core. Class instances are observed in place (own fields become tracked accessors,
 * getters become cached computed values); plain objects, arrays, Maps and Sets reached through
 * them are wrapped in deep proxies.
 */

export type Dispose = () => void;

export interface Observer {
  /** What it read, with the run (epoch) that last read it. Created when it reads a second dependency. */
  deps: Map<Dep, number> | null;
  /** Its only dependency, while it has just one (the common case): no Map needed. */
  dep: Dep | null;
  depEpoch: number;
  epoch: number;
  /** Computed values propagate at once; other observers are told at the end of the write that changed them. */
  readonly eager: boolean;
  notify(): void;
}
type Dep = Set<Observer>;

let active: Observer | null = null;
/** Dependencies the active observer read for the first time in its current run. */
let reads = 0;
let batchDepth = 0;
const pending = new Set<Observer>();
const targets = new WeakMap<object, Map<PropertyKey, Dep>>();

export const ITERATE = Symbol("iterate");

function isIndex(key: string): boolean {
  const c = key.charCodeAt(0);
  return c >= 48 && c <= 57 && String(Number(key) >>> 0) === key;
}
const RAW = Symbol("raw");

/** The observers of one key of one object. */
export function depOf(target: object, key: PropertyKey): Dep {
  let deps = targets.get(target);
  if (!deps) targets.set(target, (deps = new Map()));
  let dep = deps.get(key);
  if (!dep) deps.set(key, (dep = new Set()));
  return dep;
}

export function track(target: object, key: PropertyKey) {
  if (active) trackDep(depOf(target, key));
}

export function trackDep(dep: Dep) {
  const observer = active;
  if (!observer) return;
  if (observer.dep === dep) {
    if (observer.depEpoch !== observer.epoch) {
      observer.depEpoch = observer.epoch;
      reads++;
    }
    return;
  }
  if (!observer.dep && !observer.deps) {
    observer.dep = dep;
    observer.depEpoch = observer.epoch;
    dep.add(observer);
    reads++;
    return;
  }
  const deps = (observer.deps ??= new Map());
  if (observer.dep) {
    deps.set(observer.dep, observer.depEpoch);
    observer.dep = null;
  }
  const seen = deps.get(dep);
  if (seen === observer.epoch) return;
  if (seen === undefined) dep.add(observer);
  deps.set(dep, observer.epoch);
  reads++;
}

export function trigger(target: object, key: PropertyKey) {
  const dep = targets.get(target)?.get(key);
  if (dep) triggerDep(dep);
}

export function triggerDep(dep: Dep) {
  if (!dep.size) return;
  // Mark every computed first, then run effects: they never see a half-updated state.
  if (dep.size === 1) {
    for (const observer of dep) {
      batchDepth++;
      try {
        schedule(observer);
      } finally {
        endBatch();
      }
    }
    return;
  }
  batch(() => {
    for (const observer of [...dep]) schedule(observer);
  });
}

function schedule(observer: Observer) {
  if (observer.eager || batchDepth === 0) observer.notify();
  else pending.add(observer);
}

/** Run `fn`, telling observers once it returns, so one operation that writes several times (an array method, a
 * list of attributes) tells each once. Internal: getters, effects and renders are queued (`flush`), so code outside
 * the framework needs no batching. */
export function batch<T>(fn: () => T): T {
  batchDepth++;
  try {
    return fn();
  } finally {
    endBatch();
  }
}

function endBatch() {
  if (--batchDepth === 0) {
    while (pending.size) {
      const observers = [...pending];
      pending.clear();
      for (const o of observers) o.notify();
    }
  }
}

/** Stop tracking until resumeTracking(); cheaper than untracked() on hot paths. */
export function pauseTracking(): Observer | null {
  const previous = active;
  active = null;
  return previous;
}

export function resumeTracking(previous: Observer | null) {
  active = previous;
}

export function untracked<T>(fn: () => T): T {
  const previous = active;
  active = null;
  try {
    return fn();
  } finally {
    active = previous;
  }
}

function cleanup(observer: Observer) {
  if (observer.dep) {
    observer.dep.delete(observer);
    observer.dep = null;
  }
  if (!observer.deps) return;
  for (const dep of observer.deps.keys()) dep.delete(observer);
  observer.deps.clear();
}

/** Run `fn` as `observer`, recording what it reads. Dependencies it no longer reads are dropped. */
export function runTracked<T, A = undefined>(observer: Observer, fn: (arg: A) => T, arg?: A): T {
  const epoch = ++observer.epoch;
  const previous = active;
  const previousReads = reads;
  active = observer;
  reads = 0;
  try {
    return fn(arg as A);
  } finally {
    active = previous;
    const fresh = reads;
    reads = previousReads;
    // Every dependency read again: nothing to drop.
    if (observer.dep) {
      if (observer.depEpoch !== epoch) {
        observer.dep.delete(observer);
        observer.dep = null;
      }
    } else if (observer.deps && fresh !== observer.deps.size)
      for (const [dep, seen] of observer.deps) {
        if (seen !== epoch) {
          dep.delete(observer);
          observer.deps.delete(dep);
        }
      }
  }
}

export function stopObserver(observer: Observer) {
  cleanup(observer);
}

/** An observer that calls `onChange` when anything it read changes. */
export function createObserver(onChange: () => void): Observer {
  return { deps: null, dep: null, depEpoch: 0, epoch: 0, eager: false, notify: onChange };
}

/** Getters whose inputs changed and that someone reads, settled when the queue runs, before the effects: never
 * from half of the writes made before it. */
const settling = new Set<Computed<unknown>>();

function settleComputeds(): void {
  while (settling.size) {
    const list = [...settling];
    settling.clear();
    for (const c of list) {
      try {
        c.settle();
      } catch (error) {
        // A reader that throws as it is told (a selector's source): the other getters still settle.
        reportError(error);
      }
    }
  }
}

/** What a getter's readers last saw when it last threw: unlike any value. */
const FAILED = Symbol("failed");

class Computed<T> implements Observer {
  deps: Map<Dep, number> | null = null;
  dep: Dep | null = null;
  depEpoch = 0;
  epoch = 0;
  readonly eager = true;
  dirty = true;
  value!: T;

  constructor(
    private getter: () => T,
    private thisArg: unknown,
  ) {}

  /** Queued to settle when the queue runs, with the value its readers last saw. */
  queued = false;
  previous: T | typeof FAILED | undefined;

  notify() {
    if (this.dirty) return;
    this.dirty = true;
    const dep = this.#dep;
    // Nobody reads it: it works its value out when it is next read.
    if (!dep?.size) return;
    if (!this.queued) {
      this.queued = true;
      this.previous = this.#threw ? FAILED : this.value;
      settling.add(this as Computed<unknown>);
      wake();
    }
    // The getters that read this one are stale too, so a read of one before the queue runs works it out again.
    for (const o of dep) if (o instanceof Computed) o.notify();
  }

  /** Work the value out again, and tell the readers if it changed. */
  settle() {
    this.queued = false;
    const previous = this.previous;
    this.previous = undefined;
    if (!this.#dep?.size) return;
    let value: T;
    try {
      value = untracked(() => this.get());
    } catch {
      // Its readers run again and meet the error themselves.
      triggerDep(this.#dep);
      return;
    }
    if (!Object.is(previous, value)) triggerDep(this.#dep);
  }

  #dep: Dep | undefined;

  /** What the getter threw, kept like a value: read again until an input changes. */
  #threw = false;
  #error: unknown;

  get(): T {
    if (active) trackDep((this.#dep ??= depOf(this, "value")));
    if (this.dirty) {
      try {
        this.value = runTracked(this, () => this.getter.call(this.thisArg));
        this.#threw = false;
      } catch (error) {
        // With nothing read, no change would ever work it out again: thrown, and left to the next read.
        if (!this.dep && !this.deps?.size) throw error;
        this.#threw = true;
        this.#error = error;
      }
      this.dirty = false;
    }
    if (this.#threw) throw this.#error;
    return this.value;
  }
}

// Ownership: effects and watches made while a scope is current are disposed with it.
let currentScope: Dispose[] | null = null;

export function withScope<T>(scope: Dispose[], fn: () => T): T {
  const previous = currentScope;
  currentScope = scope;
  try {
    return fn();
  } finally {
    currentScope = previous;
  }
}

/** Effects whose inputs changed, run in a microtask, by a document's queue before it renders, or by `flush()`. */
let effectQueue: Effect[] = [];
/** How many times the queue may run again for what its own effects wrote. */
const MAX_PASSES = 1000;
let effectsScheduled = false;

/** Whether a getter is waiting to settle or an effect to run. */
export function effectsPending(): boolean {
  return effectQueue.length > 0 || settling.size > 0;
}

/** Run the queue in a microtask, unless something runs it sooner. */
function wake() {
  if (!effectsScheduled) {
    effectsScheduled = true;
    queueMicrotask(runEffects);
  }
}

/** Settle the queued getters, then run the queued effects, and what they queue in turn. */
export function runEffects() {
  effectsScheduled = false;
  for (let pass = 0; effectsPending(); pass++) {
    if (pass === MAX_PASSES) {
      // Effects that keep changing each other's inputs: stop rather than hang the page.
      for (const e of effectQueue) e.queued = false;
      effectQueue = [];
      reportError(new Error(`effects did not settle after ${MAX_PASSES} passes: two of them change each other's inputs`));
      return;
    }
    settleComputeds();
    const list = effectQueue;
    effectQueue = [];
    // Each effect runs in the document it was made in, whoever's run or write got here first: on a server
    // rendering several pages, one page's effect must never see another's `location`, cookies or timers.
    const groups = new Map<Enter | null, Effect[]>();
    for (const e of list) {
      const group = groups.get(e.enter);
      if (group) group.push(e);
      else groups.set(e.enter, [e]);
    }
    for (const [enter, group] of groups) {
      try {
        if (enter) enter(() => runGroup(group));
        else runGroup(group);
      } catch (error) {
        // A context that cannot be entered: the others still run.
        reportError(error);
      } finally {
        // What did not run (the context could not be entered) is not left marked as queued, which would keep it off
        // the queue for good. What ran and was queued again is not in the group any more.
        for (const e of group) e.queued = false;
      }
    }
  }
}

function runGroup(group: Effect[]) {
  for (let e: Effect | undefined; (e = group.shift());) {
    e.queued = false;
    if (e.disposed) continue;
    try {
      e.run();
    } catch (error) {
      reportError(error);
    }
  }
}

type Enter = (run: () => void) => void;

class Effect implements Observer {
  deps: Map<Dep, number> | null = null;
  dep: Dep | null = null;
  depEpoch = 0;
  epoch = 0;
  readonly eager = false;
  running = false;
  disposed = false;
  queued = false;

  /** How to enter the context of the document it was made in; null outside any, as in a browser. */
  readonly enter: Enter | null = currentEnter();

  constructor(private fn: () => void) {}

  /** Queued, not run: every write made before the queue runs is seen together, once. A write the effect makes
   * to what it read while it runs does not queue it again. */
  notify() {
    if (this.disposed || this.running || this.queued) return;
    this.queued = true;
    effectQueue.push(this);
    wake();
  }

  run() {
    this.running = true;
    try {
      runTracked(this, this.fn);
      // Still running: a getter it read that its own writes changed does not queue it again, as a field would not.
      settleComputeds();
    } finally {
      this.running = false;
    }
  }

  dispose = () => {
    this.disposed = true;
    cleanup(this);
  };
}

export interface LifetimeOptions {
  /** Disposes when aborted. Already aborted: nothing is made. */
  signal?: AbortSignal;
}

export function effect(fn: () => void, options?: LifetimeOptions): Dispose {
  const signal = options?.signal;
  if (signal?.aborted) return () => {};
  const e = new Effect(fn);
  if (!signal) {
    currentScope?.push(e.dispose);
    e.run();
    return e.dispose;
  }
  const dispose = () => {
    signal.removeEventListener("abort", dispose);
    e.dispose();
  };
  currentScope?.push(dispose);
  signal.addEventListener("abort", dispose, { once: true });
  e.run();
  return dispose;
}

export function watch<T>(read: () => T, onChange: (value: T, previous: T) => void, options?: LifetimeOptions): Dispose {
  let first = true;
  let previous: T;
  return effect(() => {
    const value = read();
    if (first) {
      first = false;
      previous = value;
      return;
    }
    if (!Object.is(value, previous)) {
      const old = previous;
      previous = value;
      untracked(() => onChange(value, old));
    }
  }, options);
}

/**
 * `isSelected(key)`, true for the key `source()` returns. When the source changes, only what asked about
 * the previous or the new key is notified: selecting one row of a thousand updates two rows.
 */
export function selector<K>(source: () => K): (key: K) => boolean {
  const byKey = new Map<K, Dep>();
  let current: K;
  let started = false;
  let live = 0;
  const watcher: Observer = {
    deps: null,
    dep: null,
    depEpoch: 0,
    epoch: 0,
    eager: true,
    notify() {
      const previous = current;
      current = runTracked(watcher, source);
      if (Object.is(previous, current)) return;
      batch(() => {
        const a = byKey.get(previous);
        const b = byKey.get(current);
        if (a) triggerDep(a);
        if (b) triggerDep(b);
      });
    },
  };
  return (key: K) => {
    if (!started) {
      started = true;
      current = runTracked(watcher, source);
    }
    if (active) {
      let dep = byKey.get(key);
      if (!dep) {
        // Drop keys nobody follows any more, now and then, so the table does not grow with every key ever asked.
        if (byKey.size > 2 * live + 64) {
          for (const [k, d] of byKey) if (!d.size) byKey.delete(k);
          live = byKey.size;
        }
        byKey.set(key, (dep = new Set()));
      }
      trackDep(dep);
    }
    return Object.is(key, current);
  };
}

// Deep proxies for plain data.

const proxies = new WeakMap<object, object>();

function isPlainData(value: object): boolean {
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null || proto === Map.prototype || proto === Set.prototype;
}

export function toRaw<T>(value: T): T {
  return (value && typeof value === "object" && (value as Record<symbol, T>)[RAW]) || value;
}

export function isProxy(value: unknown): boolean {
  return !!value && typeof value === "object" && !!(value as Record<symbol, unknown>)[RAW];
}

/** The items of an iterable for rendering a list: an observable array is tracked once, as a whole. */
export function itemsOf<T>(items: Iterable<T>): T[] {
  const raw = toRaw(items);
  if (raw !== items && Array.isArray(raw)) {
    track(raw, ITERATE);
    const out = new Array<T>(raw.length);
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i];
      out[i] = v !== null && typeof v === "object" ? wrap(v) : v;
    }
    return out;
  }
  return Array.isArray(items) ? items.slice() : [...items];
}

/** The observable version of a value: a deep proxy for plain data, the value itself otherwise. */
export function wrap<T>(value: T): T {
  if (!value || typeof value !== "object" || observed.has(value) || isProxy(value) || !isPlainData(value)) return value;
  return reactive(value as object) as T;
}

export function reactive<T extends object>(target: T): T {
  const raw = toRaw(target);
  let proxy = proxies.get(raw);
  if (!proxy) {
    const handler = raw instanceof Map || raw instanceof Set ? collectionHandler : objectHandler;
    proxy = new Proxy(raw, handler as ProxyHandler<object>);
    proxies.set(raw, proxy);
  }
  return proxy as T;
}

const arrayMethods: Record<PropertyKey, (this: unknown[], ...args: unknown[]) => unknown> = {};
// Mutators run on the raw array and notify once, instead of once per element they move.
for (const method of ["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"] as const) {
  arrayMethods[method] = function (this: unknown[], ...args: unknown[]) {
    const raw = toRaw(this);
    const length = raw.length;
    const values = method === "sort" || method === "copyWithin" ? args : args.map(toRaw);
    const result = (Array.prototype[method] as (...a: unknown[]) => unknown).apply(raw, values);
    batch(() => {
      const deps = targets.get(raw);
      if (deps) {
        for (const [key, dep] of deps)
          if (key === ITERATE || (key === "length" && raw.length !== length) || (typeof key === "string" && isIndex(key))) triggerDep(dep);
      }
    });
    if (result === raw) return this;
    if (method === "splice") return (result as unknown[]).map((v) => wrap(v));
    return result !== null && typeof result === "object" ? wrap(result) : result;
  };
}
for (const method of ["includes", "indexOf", "lastIndexOf"] as const) {
  arrayMethods[method] = function (this: unknown[], ...args: unknown[]) {
    const raw = toRaw(this);
    track(raw, ITERATE);
    const fn = Array.prototype[method] as (...a: unknown[]) => unknown;
    const result = fn.apply(raw, args);
    if (result === -1 || result === false) return fn.apply(raw, args.map(toRaw));
    return result;
  };
}

const objectHandler: ProxyHandler<Record<PropertyKey, unknown>> = {
  get(target, key, receiver) {
    if (key === RAW) return target;
    if (Array.isArray(target) && Object.hasOwn(arrayMethods, key)) return arrayMethods[key as string];
    const value = Reflect.get(target, key, receiver);
    if (typeof key === "symbol") return value;
    // Any change to an array's items triggers ITERATE, so one dependency covers every index.
    track(target, Array.isArray(target) && isIndex(key) ? ITERATE : key);
    return value !== null && typeof value === "object" ? wrap(value) : value;
  },
  set(target, key, value, receiver) {
    const raw = toRaw(value);
    const isArray = Array.isArray(target);
    const had = Object.hasOwn(target, key);
    const old = target[key as string];
    const oldLength = isArray ? (target as unknown as unknown[]).length : 0;
    const ok = Reflect.set(target, key, raw, receiver);
    if (!ok) return false;
    batch(() => {
      if (isArray) {
        const length = (target as unknown as unknown[]).length;
        if (key === "length") {
          if (length !== oldLength) {
            for (let i = length; i < oldLength; i++) trigger(target, String(i));
            trigger(target, "length");
            trigger(target, ITERATE);
          }
          return;
        }
        if (length !== oldLength) trigger(target, "length");
      }
      if (!had) {
        trigger(target, key);
        trigger(target, ITERATE);
      } else if (!Object.is(old, raw)) {
        trigger(target, key);
        if (isArray) trigger(target, ITERATE);
      }
    });
    return true;
  },
  deleteProperty(target, key) {
    const had = Object.hasOwn(target, key);
    const ok = Reflect.deleteProperty(target, key);
    if (ok && had) {
      batch(() => {
        trigger(target, key);
        trigger(target, ITERATE);
      });
    }
    return ok;
  },
  has(target, key) {
    if (key === RAW) return true;
    track(target, key);
    return Reflect.has(target, key);
  },
  ownKeys(target) {
    track(target, Array.isArray(target) ? "length" : ITERATE);
    return Reflect.ownKeys(target);
  },
};

type Collection = Map<unknown, unknown> & Set<unknown>;

const collectionMethods: Record<PropertyKey, (this: Collection, ...args: never[]) => unknown> = {
  get(key: unknown) {
    const target = toRaw(this);
    const k = toRaw(key);
    track(target, k as PropertyKey);
    return wrap(target.get(k));
  },
  has(key: unknown) {
    const target = toRaw(this);
    const k = toRaw(key);
    track(target, k as PropertyKey);
    return target.has(k);
  },
  set(key: unknown, value: unknown) {
    const target = toRaw(this);
    const k = toRaw(key);
    const v = toRaw(value);
    const had = target.has(k);
    const old = target.get(k);
    target.set(k, v);
    if (!had || !Object.is(old, v)) {
      batch(() => {
        trigger(target, k as PropertyKey);
        trigger(target, ITERATE);
      });
    }
    return this;
  },
  add(value: unknown) {
    const target = toRaw(this);
    const v = toRaw(value);
    if (!target.has(v)) {
      target.add(v);
      batch(() => {
        trigger(target, v as PropertyKey);
        trigger(target, ITERATE);
      });
    }
    return this;
  },
  delete(key: unknown) {
    const target = toRaw(this);
    const k = toRaw(key);
    const had = target.has(k);
    const result = target.delete(k);
    if (had) {
      batch(() => {
        trigger(target, k as PropertyKey);
        trigger(target, ITERATE);
      });
    }
    return result;
  },
  clear() {
    const target = toRaw(this);
    if (target.size === 0) return;
    const keys = [...target.keys()];
    target.clear();
    batch(() => {
      for (const k of keys) trigger(target, k as PropertyKey);
      trigger(target, ITERATE);
    });
  },
  forEach(callback: (value: unknown, key: unknown, collection: unknown) => void, thisArg?: unknown) {
    const target = toRaw(this);
    track(target, ITERATE);
    target.forEach((value: unknown, key: unknown) => callback.call(thisArg, wrap(value), wrap(key), this));
  },
};

function iterator(kind: "keys" | "values" | "entries" | typeof Symbol.iterator) {
  return function (this: Collection) {
    const target = toRaw(this);
    track(target, ITERATE);
    const source = (target[kind as "keys"] as () => Iterator<unknown>).call(target);
    const pairs = kind === "entries" || (kind === Symbol.iterator && target instanceof Map);
    return {
      next() {
        const { value, done } = source.next();
        if (done) return { value, done };
        return { value: pairs ? (value as unknown[]).map(wrap) : wrap(value), done };
      },
      [Symbol.iterator]() {
        return this;
      },
    };
  };
}
for (const kind of ["keys", "values", "entries", Symbol.iterator] as const) {
  collectionMethods[kind as string] = iterator(kind);
}

const collectionHandler: ProxyHandler<Collection> = {
  get(target, key) {
    if (key === RAW) return target;
    if (key === "size") {
      track(target, ITERATE);
      return target.size;
    }
    if (Object.hasOwn(collectionMethods, key) && key in target) return collectionMethods[key as string];
    return Reflect.get(target, key, target);
  },
};

// Class instances: observed in place.

const observed = new WeakSet<object>();

/** Turn the own data properties of `instance` into tracked accessors. Idempotent. */
/** Make one field of an instance observable: its value and its observers live in the accessor's closure. */
function observeField(instance: object, key: string, initial: unknown, enumerable: boolean) {
  let value = toRaw(initial);
  let dep: Dep | undefined;
  Object.defineProperty(instance, key, {
    enumerable,
    configurable: true,
    get() {
      if (active) trackDep((dep ??= new Set()));
      return value !== null && typeof value === "object" ? wrap(value) : value;
    },
    set(next: unknown) {
      const raw = toRaw(next);
      if (Object.is(raw, value)) return;
      value = raw;
      if (dep) triggerDep(dep);
    },
  });
}

export function observeInstance<T extends object>(instance: T, readonly?: ReadonlySet<string>, fields?: readonly string[]): T {
  if (observed.has(instance) || isProxy(instance)) return instance;
  observed.add(instance);
  // The fields the class declares, known at build time: class fields are configurable, enumerable data.
  if (fields && Object.isExtensible(instance)) {
    for (let i = 0; i < fields.length; i++) {
      const key = fields[i];
      if (!Object.hasOwn(instance, key)) continue;
      const value = (instance as Record<string, unknown>)[key];
      // A readonly field holding a primitive never changes: nothing to observe.
      if (readonly?.has(key) && (value === null || typeof value !== "object")) continue;
      observeField(instance, key, value, true);
    }
    return instance;
  }
  for (const key of Object.keys(instance)) {
    const desc = Object.getOwnPropertyDescriptor(instance, key);
    if (!desc || !("value" in desc) || !desc.configurable) continue;
    observeField(instance, key, desc.value, !!desc.enumerable);
  }
  return instance;
}

/** Make a plain object observable in place (mocks handed to the framework). */
export function observeMock<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  if (isProxy(value)) return value;
  if (Array.isArray(value) || value instanceof Map || value instanceof Set) return wrap(value);
  return observeInstance(value as object) as T;
}

const computeds = new WeakMap<object, Map<() => unknown, Computed<unknown>>>();

/** Make the getters on `proto` cached computed values per instance. */
export function computeGetters(proto: object) {
  for (const [key, desc] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
    if (!desc.get || key === "constructor") continue;
    const getter = desc.get;
    Object.defineProperty(proto, key, {
      ...desc,
      get(this: object) {
        let map = computeds.get(this);
        if (!map) computeds.set(this, (map = new Map()));
        let computed = map.get(getter);
        if (!computed) map.set(getter, (computed = new Computed(getter, this)));
        return computed.get();
      },
    });
  }
}
