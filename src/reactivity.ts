/**
 * Reactivity core. Class instances are observed in place (own fields become tracked accessors,
 * getters become cached computed values); plain objects, arrays, Maps and Sets reached through
 * them are wrapped in deep proxies.
 */

export type Dispose = () => void;

interface Observer {
  deps: Set<Dep>;
  /** Computed values propagate at once; effects may be deferred to the end of a batch. */
  readonly eager: boolean;
  notify(): void;
}
type Dep = Set<Observer>;

let active: Observer | null = null;
let batchDepth = 0;
const pending = new Set<Observer>();
const targets = new WeakMap<object, Map<PropertyKey, Dep>>();

export const ITERATE = Symbol("iterate");
const RAW = Symbol("raw");

export function track(target: object, key: PropertyKey) {
  if (!active) return;
  let deps = targets.get(target);
  if (!deps) targets.set(target, (deps = new Map()));
  let dep = deps.get(key);
  if (!dep) deps.set(key, (dep = new Set()));
  if (!dep.has(active)) {
    dep.add(active);
    active.deps.add(dep);
  }
}

export function trigger(target: object, key: PropertyKey) {
  const dep = targets.get(target)?.get(key);
  if (!dep) return;
  // Mark every computed first, then run effects: they never see a half-updated state.
  batch(() => {
    for (const observer of [...dep]) schedule(observer);
  });
}

function schedule(observer: Observer) {
  if (observer.eager || batchDepth === 0) observer.notify();
  else pending.add(observer);
}

/** Run `fn`, delaying effects until it returns, so they see the final state only once. */
export function batch<T>(fn: () => T): T {
  batchDepth++;
  try {
    return fn();
  } finally {
    if (--batchDepth === 0) {
      while (pending.size) {
        const observers = [...pending];
        pending.clear();
        for (const o of observers) o.notify();
      }
    }
  }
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
  for (const dep of observer.deps) dep.delete(observer);
  observer.deps.clear();
}

/** Run `fn` as `observer`, recording what it reads. */
export function runTracked<T>(observer: Observer, fn: () => T): T {
  cleanup(observer);
  const previous = active;
  active = observer;
  try {
    return fn();
  } finally {
    active = previous;
  }
}

export function stopObserver(observer: Observer) {
  cleanup(observer);
}

/** An observer that calls `onChange` when anything it read changes. */
export function createObserver(onChange: () => void): Observer {
  return { deps: new Set(), eager: false, notify: onChange };
}

class Computed<T> implements Observer {
  deps = new Set<Dep>();
  readonly eager = true;
  dirty = true;
  value!: T;

  constructor(private getter: () => T, private thisArg: unknown) {}

  notify() {
    if (!this.dirty) {
      this.dirty = true;
      trigger(this, "value");
    }
  }

  get(): T {
    track(this, "value");
    if (this.dirty) {
      this.value = runTracked(this, () => this.getter.call(this.thisArg));
      this.dirty = false;
    }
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

class Effect implements Observer {
  deps = new Set<Dep>();
  readonly eager = false;
  running = false;
  disposed = false;

  constructor(private fn: () => void) {}

  notify() {
    if (!this.disposed) this.run();
  }

  run() {
    if (this.running) return;
    this.running = true;
    try {
      runTracked(this, this.fn);
    } finally {
      this.running = false;
    }
  }

  dispose = () => {
    this.disposed = true;
    cleanup(this);
  };
}

export function effect(fn: () => void): Dispose {
  const e = new Effect(fn);
  currentScope?.push(e.dispose);
  e.run();
  return e.dispose;
}

export function watch<T>(read: () => T, onChange: (value: T, previous: T) => void): Dispose {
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
  });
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

/** The observable version of a value: a deep proxy for plain data, the value itself otherwise. */
export function wrap<T>(value: T): T {
  if (!value || typeof value !== "object" || isProxy(value) || !isPlainData(value)) return value;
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
for (const method of ["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"] as const) {
  arrayMethods[method] = function (this: unknown[], ...args: unknown[]) {
    return batch(() => untracked(() => (Array.prototype[method] as (...a: unknown[]) => unknown).apply(this, args)));
  };
}
for (const method of ["includes", "indexOf", "lastIndexOf"] as const) {
  arrayMethods[method] = function (this: unknown[], ...args: unknown[]) {
    const raw = toRaw(this);
    track(raw, "length");
    for (let i = 0; i < raw.length; i++) track(raw, String(i));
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
    track(target, key);
    return wrap(value);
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
export function observeInstance<T extends object>(instance: T): T {
  if (observed.has(instance) || isProxy(instance)) return instance;
  observed.add(instance);
  for (const key of Object.keys(instance)) {
    const desc = Object.getOwnPropertyDescriptor(instance, key);
    if (!desc || !("value" in desc) || !desc.configurable) continue;
    let value = toRaw(desc.value);
    Object.defineProperty(instance, key, {
      enumerable: desc.enumerable,
      configurable: true,
      get() {
        track(instance, key);
        return wrap(value);
      },
      set(next: unknown) {
        const raw = toRaw(next);
        if (Object.is(raw, value)) return;
        value = raw;
        trigger(instance, key);
      },
    });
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
