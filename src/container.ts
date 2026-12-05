import { observeMock, reactive, withScope, type Dispose } from "./reactivity.ts";
import { flushRenders, reportError } from "./scheduler.ts";
import { isServerRender, serverState, writeState, PendingTaskEvent } from "./ssr.ts";
import { SERVER_RENDER } from "./flags.ts";

export type Token<T = unknown> = string & { readonly __type?: T };

/** A module whose exports are provider functions. The plugin replaces it with the generated container.
 * @deprecated Provide services from a services file with `container<Provides, Needs>()` on the view. */
export type ContainerModule = { readonly [provider: string]: (...deps: never[]) => unknown };

/** What generated code asks the container for while it builds an instance. */
export interface Deps {
  /** A dependency of the instance being built. */
  dep(token: string): unknown;
  lazy(token: string): { get(): unknown };
  factory(token: string): { create(props: object): object };
  /** The container's props, for a provider that takes `Props`. */
  readonly props: object;
}

/** Builds an instance of a class, written by the plugin: `(c, p) => new TodoList(c.dep("…"), p)`. */
export type Make = (c: Deps, props: object) => object;

/** Written by the plugin into every linked container module. */
export interface ContainerMeta {
  /** Each provider, as a call of the module's function with its dependencies. */
  providers: { token: string; make(c: Deps, module: Record<string, (...args: unknown[]) => unknown>): unknown }[];
  /** Startable classes that may live in this container, built and started eagerly. */
  eager: string[];
  file: string;
}

export interface Binding<T = unknown> {
  readonly token: string;
  /** A fixed instance, or one built for the element that asks. */
  readonly value?: T;
  readonly create?: (props: object) => T;
  readonly __binding: true;
}

// Registry, filled in by the generated registry module.

const makers = new Map<string, Make>();
/** Classes built once per element that asks, because they take its props. */
const perElement = new Set<string>();
const aliases = new Map<string, string>();
export const TOKEN = Symbol("earkeep.token");

/** By container module: the classes it builds when it is not the root. */
const buildsByModule = new Map<string, Set<string>>();

export function registerMaker(token: string, make: Make) {
  makers.set(token, make);
}

export function registerMakers(
  make: Record<string, Make>,
  elementScoped: string[],
  aliasMap: Record<string, string>,
  builds: Record<string, string[]>,
) {
  for (const [token, fn] of Object.entries(make)) makers.set(token, fn);
  for (const [file, list] of Object.entries(builds)) buildsByModule.set(file, new Set(list));
  for (const token of elementScoped) perElement.add(token);
  for (const [k, v] of Object.entries(aliasMap)) aliases.set(k, v);
}

export function tokenOf(target: unknown): string | undefined {
  if (typeof target === "string") return target;
  return (target as Record<symbol, string> | undefined)?.[TOKEN];
}

/** The class a token is built as: itself, or the one class implementing the interface. */
const classOf = (token: string) => aliases.get(token) ?? token;
/** A short name for messages. */
const nameOf = (token: string) => token.slice(token.lastIndexOf("#") + 1);

// Events.

export const NOT_FOUND = Symbol("not found");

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
  /** Set when a container tried to build the instance and failed. */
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

/** Asks whether a container exists above, and collects override bindings. */
class ProbeEvent extends Event {
  static readonly type = "earkeep:probe";
  container: ContainerImpl | null = null;
  overrides = new Map<string, Binding>();
  constructor() {
    super(ProbeEvent.type, { bubbles: true, composed: true });
  }
}

/** Ask the elements above `element` what they override. From inside a shadow root its events, being
 * composed, go on past it to its host. */
function probeFrom(element: Element): ProbeEvent {
  const probe = new ProbeEvent();
  element.parentNode?.dispatchEvent(probe);
  return probe;
}

// Bindings.

/** @deprecated In a test or story, `fake<T>(value)`; at the app's entry, `override()` of the boundaries stays. */
export function value<T>(token: string, instance: T): Binding<T>;
export function value<T>(instance: T): Binding<T>;
export function value<T>(tokenOrInstance: unknown, instance?: T): Binding<T> {
  if (arguments.length < 2 || typeof tokenOrInstance !== "string") {
    throw new Error("value<T>(instance) needs its type argument; was this file processed by the Earkeep Vite plugin?");
  }
  return { token: tokenOrInstance, value: observeMock(instance) as T, __binding: true };
}

export function factoryBinding<T>(token: string, create: (props: object) => T): Binding<T> {
  return { token, create, __binding: true };
}

function bindingInstance(binding: Binding, requester: HTMLElement | null): unknown {
  if (binding.create) return binding.create(propsOf(requester));
  return binding.value;
}

export const PROPS = Symbol.for("earkeep.props");
function propsOf(requester: HTMLElement | null): object {
  return (requester as unknown as Record<symbol, object> | null)?.[PROPS] ?? reactive({});
}

/** Replace bindings for everything inside `root`. Used by the gallery and tests, and by an app's entry for its boundaries.
 * @deprecated In a test or story, `mount`, `story` and `container` from `@earkeep/framework/testing` with `fakes`. */
export function override(root: Element, bindings: Binding[]): Dispose {
  const map = new Map(bindings.map((b) => [b.token, b]));
  const onInject = (e: Event) => {
    const event = e as InjectEvent;
    const binding = map.get(event.token);
    if (!binding) return;
    event.instance = bindingInstance(binding, event.requester);
    event.handled = true;
    event.stopPropagation();
  };
  const onProbe = (e: Event) => {
    const probe = e as ProbeEvent;
    for (const [token, binding] of map) if (!probe.overrides.has(token)) probe.overrides.set(token, binding);
  };
  root.addEventListener(InjectEvent.type, onInject);
  root.addEventListener(ProbeEvent.type, onProbe);
  return () => {
    root.removeEventListener(InjectEvent.type, onInject);
    root.removeEventListener(ProbeEvent.type, onProbe);
  };
}

// Containers.

export interface Container {
  /** By token, or by class for a concrete class. */
  resolve<T>(token: Token<T> | (abstract new (...args: never[]) => T)): T | undefined;
  /** The instance of `T`, a class or an interface the container builds, with its module loaded first. Code
   * outside the framework names the type only (`import type`), so the class stays out of its chunk: the Vite
   * plugin passes the token and the module's `import()`. */
  load<T>(): Promise<T>;
  /** Every restore() (after SSR), then every start(), each after the models it depends on. */
  start(): Promise<void>;
  /** Abort pending starts, then every stop(), dependents before their dependencies. */
  stop(): Promise<void>;
}

interface Built {
  instance: object;
  token: string;
  deps: object[];
  start?: Promise<void>;
  started: boolean;
  /** Started without failing. One that failed stays not done, and what depends on it waits for its failure. */
  done?: boolean;
  scope: Dispose[];
}

const live = new Set<ContainerImpl>();
const builtInfo = new WeakMap<object, Built>();

export interface ContainerOptions {
  module?: ContainerModule;
  props?: object;
  overrides?: Binding[];
  element?: Element;
}

export class ContainerImpl implements Container, Deps {
  private providers = new Map<string, (c: Deps) => unknown>();
  /** The dependencies of each instance being built, innermost last, for start order. */
  private frames: unknown[][] = [];
  /** Who is being built, innermost last, for messages. */
  private building: string[] = [];
  private instances = new Map<string, unknown>();
  private built: Built[] = [];
  private overrides: Map<string, Binding>;
  private parent: ((token: string, requester: HTMLElement | null) => unknown) | null = null;
  private controller = new AbortController();
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<void> | null = null;
  private starting = false;
  private stopped = false;
  private meta: ContainerMeta | undefined;
  readonly props: object;
  readonly element?: Element;

  constructor(options: ContainerOptions) {
    this.props = options.props ?? reactive({});
    this.element = options.element;
    this.overrides = new Map((options.overrides ?? []).map((b) => [b.token, b]));
    const meta = (options.module as unknown as { __ekContainer?: ContainerMeta } | undefined)?.__ekContainer;
    this.meta = meta;
    if (options.module && !meta) throw new Error("This container module was not processed by the Earkeep Vite plugin");
    const module = options.module as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const p of meta?.providers ?? []) this.providers.set(p.token, (c) => p.make(c, module));
    if (options.element) {
      const probe = probeFrom(options.element);
      for (const [token, binding] of probe.overrides) if (!this.overrides.has(token)) this.overrides.set(token, binding);
      if (probe.container) {
        const element = options.element;
        this.parent = (token, requester) => {
          const event = new InjectEvent(token as Token, requester ?? (element as HTMLElement));
          element.parentNode?.dispatchEvent(event);
          if (event.error) throw event.error;
          return event.handled ? event.instance : NOT_FOUND;
        };
      }
    }
    live.add(this);
  }

  get isRoot() {
    return this.parent === null;
  }

  /** Whether this container builds `token` rather than leaving it to the containers above. */
  private builds(token: string): boolean {
    if (this.providers.has(token)) return true;
    const cls = classOf(token);
    // Not the root: only classes that need one of its providers, through the classes they depend on.
    return makers.has(cls) && (this.isRoot || !!buildsByModule.get(this.meta?.file ?? "")?.has(cls));
  }

  /** Answer `token` here, or NOT_FOUND to let it go on to the containers above. */
  handle(token: string, requester: HTMLElement | null): unknown {
    const binding = this.overrides.get(token);
    if (binding) return bindingInstance(binding, requester);
    if (!this.builds(token)) return NOT_FOUND;
    return this.get(token, requester);
  }

  lookup(token: string, requester: HTMLElement | null): unknown {
    const result = this.handle(token, requester);
    if (result !== NOT_FOUND) return result;
    return this.parent ? this.parent(token, requester) : NOT_FOUND;
  }

  private require(token: string, requester: HTMLElement | null, by: string): unknown {
    const result = this.lookup(token, requester);
    if (result === NOT_FOUND) throw new Error(`${by} needs ${token}, and nothing provides it`);
    return result;
  }

  /** The elements whose asking is being answered, innermost last: what a
   * class taking `Props` reached through a dependency is built for. */
  private requesters: (HTMLElement | null)[] = [];

  private get(token: string, requester: HTMLElement | null): unknown {
    if (this.stopped) throw new Error("This container has stopped");
    const provider = this.providers.get(token);
    if (provider) {
      if (this.instances.has(token)) return this.instances.get(token);
      this.requesters.push(requester);
      let built: [unknown, unknown[]];
      try {
        built = this.collect(`provider for ${nameOf(token)}`, () => provider(this));
      } finally {
        this.requesters.pop();
      }
      const [result, deps] = built;
      const instance = observeMock(result);
      this.instances.set(token, instance);
      if (instance && typeof instance === "object") this.track(instance as object, token, deps);
      return instance;
    }
    const cls = classOf(token);
    const scoped = perElement.has(cls);
    if (!scoped && this.instances.has(cls)) return this.instances.get(cls);
    this.requesters.push(requester);
    let instance: object;
    try {
      instance = this.construct(cls, requester ? propsOf(requester) : reactive({}));
    } finally {
      this.requesters.pop();
    }
    if (!scoped) {
      this.instances.set(cls, instance);
      // Its dependencies are on the record construct() made as it built it.
      this.track(instance, cls, []);
    }
    return instance;
  }

  private construct(cls: string, props: object): object {
    const [instance, deps] = this.collect(nameOf(cls), () => makers.get(cls)!(this, props));
    builtInfo.set(instance, {
      instance,
      token: cls,
      deps: deps.filter((a): a is object => !!a && typeof a === "object" && builtInfo.has(a)),
      started: false,
      scope: [],
    });
    return instance;
  }

  /** Run `build`, noting the dependencies it asks for. */
  private collect<T>(by: string, build: () => T): [T, unknown[]] {
    const deps: unknown[] = [];
    this.frames.push(deps);
    this.building.push(by);
    try {
      return [build(), deps];
    } finally {
      this.frames.pop();
      this.building.pop();
    }
  }

  private get by() {
    return this.building[this.building.length - 1] ?? "";
  }

  dep(token: string): unknown {
    // Asked for while answering an element: built for that element too, so a
    // class taking Props behind a provider gets its props.
    const value = this.require(token, this.requesters[this.requesters.length - 1] ?? null, this.by);
    this.frames[this.frames.length - 1]?.push(value);
    return value;
  }

  lazy(token: string): { get(): unknown } {
    const by = this.by;
    let cached: unknown;
    let done = false;
    return {
      get: () => {
        if (!done) {
          cached = this.require(token, null, by);
          done = true;
        }
        return cached;
      },
    };
  }

  factory(token: string): { create(props: object): object } {
    const cls = classOf(token);
    if (!makers.has(cls)) throw new Error(`${this.by} needs Factory<${nameOf(token)}>, which is not a class`);
    return { create: (p: object) => this.construct(cls, reactive({ ...p })) };
  }

  /** Remember an instance this container built, restore its server state and start it if the container runs. */
  private track(instance: object, token: string, deps: unknown[]) {
    let info = builtInfo.get(instance);
    if (!info) {
      info = {
        instance,
        token,
        deps: deps.filter((a): a is object => !!a && typeof a === "object" && builtInfo.has(a)),
        started: false,
        scope: [],
      };
      builtInfo.set(instance, info);
    }
    info.token = token;
    this.built.push(info);
    const restore = (instance as { restore?(state: unknown): void }).restore;
    const state = SERVER_RENDER ? serverState() : null;
    if (restore && state && token in state) restore.call(instance, state[token]);
    if (this.starting) this.startOne(info);
  }

  private startOne(info: Built): Promise<void> {
    if (info.start) return info.start;
    const start = (info.instance as { start?(signal: AbortSignal): unknown }).start;
    const name = info.instance.constructor.name;
    const run = async () => {
      if (!start || this.controller.signal.aborted) return;
      info.started = true;
      try {
        await withScope(info.scope, () => start.call(info.instance, this.controller.signal));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${name}.start() failed: ${message}`, { cause: error });
      }
    };
    // Its dependencies were all built here (track() keeps only those), so each has a record; those still
    // starting, or failed, are what it waits for.
    const deps = info.deps.map((d) => builtInfo.get(d)!);
    const pending = deps.filter((d) => d.start && !d.done);
    if (pending.length === 0) {
      // Nothing to wait for: start at once, so the first render already sees `loading` and the like.
      info.start = run();
    } else {
      info.start = Promise.all(pending.map((d) => d.start)).then(run, (error: Error) => {
        throw new Error(`${name} did not start, because a model it depends on failed. ${error.message}`, { cause: error });
      });
    }
    // A failure is reported by whoever awaits the start (whenStarted(), attachContainer); not here as well.
    info.start.then(
      () => (info.done = true),
      () => {},
    );
    return info.start;
  }

  async load<T>(...args: unknown[]): Promise<T> {
    const [token, module] = args as [string | undefined, (() => Promise<unknown>) | undefined];
    if (!token) throw new Error("container.load<T>() needs the framework's Vite plugin, which names T");
    await module?.();
    const instance = this.resolve<T>(token as Token<T>);
    if (instance === undefined) throw new Error(`the container builds no ${nameOf(token)}`);
    return instance;
  }

  resolve<T>(token: Token<T> | (abstract new (...args: never[]) => T)): T | undefined {
    const t = tokenOf(token);
    if (!t || this.stopped) return undefined;
    const result = this.lookup(t, null);
    return result === NOT_FOUND ? undefined : (result as T);
  }

  start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    this.starting = true;
    for (const token of this.meta?.eager ?? []) {
      try {
        this.handle(token, null);
      } catch {
        // Not resolvable from here: it lives in a container below.
      }
    }
    for (const info of [...this.built]) this.startOne(info);
    this.startPromise = this.whenStarted();
    this.startPromise.catch(() => {});
    return this.startPromise;
  }

  /** Resolves once every start() of this container has finished, including ones begun meanwhile. */
  async whenStarted(): Promise<void> {
    let count = -1;
    while (count !== this.built.length) {
      count = this.built.length;
      await Promise.all(this.built.map((b) => b.start ?? Promise.resolve()));
    }
  }

  stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    this.stopped = true;
    this.starting = false;
    this.controller.abort();
    live.delete(this);
    const mine = new Set(this.built.map((b) => b.instance));
    const dependents = new Map<object, Built[]>();
    for (const b of this.built) for (const d of b.deps) if (mine.has(d)) dependents.set(d, [...(dependents.get(d) ?? []), b]);
    const stops = new Map<Built, Promise<void>>();
    const stopOne = (b: Built): Promise<void> => {
      let p = stops.get(b);
      if (p) return p;
      p = Promise.all((dependents.get(b.instance) ?? []).map(stopOne)).then(async () => {
        b.scope.forEach((dispose) => dispose());
        b.scope.length = 0;
        if (!b.started) return;
        const stop = (b.instance as { stop?(): unknown }).stop;
        await stop?.call(b.instance);
      });
      stops.set(b, p);
      return p;
    };
    this.stopPromise = Promise.all(this.built.map(stopOne)).then(() => {
      this.instances.clear();
      this.built = [];
    });
    return this.stopPromise;
  }
}

/** Attach a container to an element: it answers injections from inside it and starts at once.
 * @deprecated Views provide services with `container<Provides, Needs>()`, built in an overlay. */
/** The container an element owns (a view element's `static container`), while it runs. For code outside the
 * framework that has to reach it, such as an app answering its older views from it while they move over. */
export function containerOf(element: Element): Container | undefined {
  for (const container of live) if (container.element === element) return container;
  return undefined;
}

export function attachContainer(
  element: HTMLElement,
  module: ContainerModule | undefined,
  props: object,
  overrides?: Binding[],
): ContainerImpl {
  const container = new ContainerImpl({ module, props, element, overrides });
  const onInject = (e: Event) => {
    const event = e as InjectEvent;
    try {
      const result = container.handle(event.token, event.requester);
      if (result === NOT_FOUND) return;
      event.instance = result;
      event.handled = true;
    } catch (error) {
      event.error = error;
    }
    event.stopPropagation();
  };
  const onProbe = (e: Event) => {
    const probe = e as ProbeEvent;
    probe.container ??= container;
  };
  element.addEventListener(InjectEvent.type, onInject);
  element.addEventListener(ProbeEvent.type, onProbe);
  const stop = container.stop.bind(container);
  container.stop = () => {
    element.removeEventListener(InjectEvent.type, onInject);
    element.removeEventListener(ProbeEvent.type, onProbe);
    return stop();
  };
  const started = container.start();
  if (!SERVER_RENDER) {
    started.catch((e) => reportError(e, element));
    return container;
  }
  const complete = started
    .catch((e) => reportError(e, element))
    .then(() => flushRenders())
    .then(() => {
      if (isServerRender()) writeSnapshots();
    });
  element.dispatchEvent(new PendingTaskEvent(complete));
  return container;
}

/** Other holders of instances (the overlays) that add their state to the snapshot. */
export const snapshotSources = new Set<(state: Record<string, unknown>) => void>();

/** Collect snapshot() of every live model, keyed by token (a container) or overlay path and token (an overlay). */
export function writeSnapshots() {
  const state: Record<string, unknown> = {};
  for (const source of snapshotSources) source(state);
  for (const container of live) {
    // A server rendering several pages at once: only this page's.
    if (container.element && container.element.ownerDocument !== document) continue;
    for (const b of (container as unknown as { built: Built[] }).built) {
      const snapshot = (b.instance as { snapshot?(): unknown }).snapshot;
      if (snapshot) state[b.token] = JSON.parse(JSON.stringify(snapshot.call(b.instance)));
    }
  }
  writeState(state);
}
