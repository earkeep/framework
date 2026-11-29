import { observeMock, reactive, withScope, type Dispose } from "./reactivity.ts";
import { flushRenders, reportError } from "./scheduler.ts";
import { isServerRender, serverState, writeState, PendingTaskEvent } from "./ssr.ts";
import { SERVER_RENDER } from "./flags.ts";

export type Token<T = unknown> = string & { readonly __type?: T };

/** A module whose exports are provider functions. The plugin replaces it with the generated container. */
export type ContainerModule = { readonly [provider: string]: (...deps: never[]) => unknown };

export type DepSpec =
  | { kind: "token"; token: string }
  | { kind: "props" }
  | { kind: "lazy"; token: string }
  | { kind: "factory"; token: string }
  | { kind: "unresolved"; text: string };

export interface Recipe {
  token: string;
  ctor: new (...args: unknown[]) => object;
  deps: DepSpec[];
}

interface ProviderMeta {
  name: string;
  token: string;
  deps: DepSpec[];
  layer?: boolean;
}

/** Written by the plugin into every linked container module. */
export interface ContainerMeta {
  providers: ProviderMeta[];
  /** Startable classes that may live in this container, built and started eagerly. */
  eager: string[];
  layer?: Record<string, unknown>;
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

const recipes = new Map<string, Recipe>();
const aliases = new Map<string, string>();
const needsCache = new Map<string, Set<string>>();
export const TOKEN = Symbol("earkeep.token");

export function registerRecipes(list: Recipe[], aliasMap: Record<string, string>) {
  for (const r of list) recipes.set(r.token, r);
  for (const [k, v] of Object.entries(aliasMap)) aliases.set(k, v);
  needsCache.clear();
}

export function tokenOf(target: unknown): string | undefined {
  if (typeof target === "string") return target;
  return (target as Record<symbol, string> | undefined)?.[TOKEN];
}

const recipeFor = (token: string) => recipes.get(aliases.get(token) ?? token);
/** A class with a parameter nothing can inject is never built automatically (a provider builds it). */
const buildable = (recipe: Recipe | undefined) => !!recipe && !recipe.deps.some((d) => d.kind === "unresolved");

/** Every token `token` depends on, transitively, through auto-bound classes. */
function needs(token: string): Set<string> {
  let set = needsCache.get(token);
  if (set) return set;
  set = new Set([token]);
  needsCache.set(token, set);
  const alias = aliases.get(token);
  if (alias) for (const t of needs(alias)) set.add(t);
  const recipe = recipes.get(token);
  for (const dep of recipe?.deps ?? []) {
    if (dep.kind === "token" || dep.kind === "lazy" || dep.kind === "factory") for (const t of needs(dep.token)) set.add(t);
  }
  return set;
}

// Events.

const NOT_FOUND = Symbol("not found");

export class InjectEvent<T = unknown> extends Event {
  static readonly type = "earkeep:inject" as const;
  instance?: T;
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
}

/** Asks whether a container exists above, and collects override bindings. */
class ProbeEvent extends Event {
  static readonly type = "earkeep:probe";
  container: ContainerImpl | null = null;
  overrides = new Map<string, Binding>();
  constructor() {
    super(ProbeEvent.type, { bubbles: true, composed: true });
  }
}

function parentOf(node: Node): Node | null {
  return node.parentNode instanceof ShadowRoot ? node.parentNode : node.parentNode ?? (node as unknown as ShadowRoot).host ?? null;
}

function probeFrom(element: Element): ProbeEvent {
  const probe = new ProbeEvent();
  const start = parentOf(element);
  start?.dispatchEvent(probe);
  return probe;
}

// Bindings.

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

/** Replace bindings for everything inside `root`. Used by the gallery and tests. */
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
  done?: boolean;
  failed?: boolean;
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

export class ContainerImpl implements Container {
  private providers = new Map<string, { fn: (...args: unknown[]) => unknown; deps: DepSpec[] }>();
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
    for (const p of meta?.providers ?? []) {
      const source = (p.layer ? meta!.layer : options.module) as Record<string, (...args: unknown[]) => unknown>;
      this.providers.set(p.token, { fn: source[p.name], deps: p.deps });
    }
    if (options.element) {
      const probe = probeFrom(options.element);
      for (const [token, binding] of probe.overrides) if (!this.overrides.has(token)) this.overrides.set(token, binding);
      if (probe.container) {
        const element = options.element;
        this.parent = (token, requester) => {
          const event = new InjectEvent(token as Token, requester ?? (element as HTMLElement));
          parentOf(element)?.dispatchEvent(event);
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
    if (!buildable(recipeFor(token))) return false;
    if (this.isRoot) return true;
    for (const t of needs(aliases.get(token) ?? token)) if (this.providers.has(t)) return true;
    return false;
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

  private get(token: string, requester: HTMLElement | null): unknown {
    if (this.stopped) throw new Error("This container has stopped");
    const provider = this.providers.get(token);
    if (provider) {
      if (this.instances.has(token)) return this.instances.get(token);
      const args = provider.deps.map((d) => this.dep(d, null, `provider for ${token}`));
      const instance = observeMock(provider.fn(...args));
      this.instances.set(token, instance);
      if (instance && typeof instance === "object") this.track(instance as object, token, args);
      return instance;
    }
    const classToken = aliases.get(token) ?? token;
    const recipe = recipes.get(classToken)!;
    const perElement = recipe.deps.some((d) => d.kind === "props");
    if (!perElement && this.instances.has(classToken)) return this.instances.get(classToken);
    const instance = this.construct(recipe, requester ? propsOf(requester) : reactive({}));
    if (!perElement) {
      this.instances.set(classToken, instance);
      this.track(instance, classToken, builtInfo.get(instance)?.deps ?? []);
    }
    return instance;
  }

  private construct(recipe: Recipe, props: object): object {
    const args = recipe.deps.map((d) => this.dep(d, props, recipe.ctor.name));
    const instance = new recipe.ctor(...args);
    builtInfo.set(instance, { instance, token: recipe.token, deps: args.filter((a): a is object => !!a && typeof a === "object" && builtInfo.has(a)), started: false, scope: [] });
    return instance;
  }

  private dep(spec: DepSpec, props: object | null, by: string): unknown {
    switch (spec.kind) {
      case "props":
        return props ?? this.props;
      case "token":
        return this.require(spec.token, null, by);
      case "lazy": {
        let cached: unknown;
        let done = false;
        return {
          get: () => {
            if (!done) {
              cached = this.require(spec.token, null, by);
              done = true;
            }
            return cached;
          },
        };
      }
      case "factory": {
        const recipe = recipeFor(spec.token);
        if (!recipe) throw new Error(`${by} needs Factory<${spec.token}>, which is not a class`);
        return { create: (p: object) => this.construct(recipe, reactive({ ...p })) };
      }
      case "unresolved":
        throw new Error(`${by} needs "${spec.text}", which nothing provides`);
    }
  }

  /** Remember an instance this container built, restore its server state and start it if the container runs. */
  private track(instance: object, token: string, deps: unknown[]) {
    let info = builtInfo.get(instance);
    if (!info) {
      info = { instance, token, deps: deps.filter((a): a is object => !!a && typeof a === "object" && builtInfo.has(a)), started: false, scope: [] };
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
    const waits = info.deps.map((d) => {
      const depInfo = builtInfo.get(d);
      return depInfo?.start ?? Promise.resolve();
    });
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
    const pending = info.deps.map((d) => builtInfo.get(d)).filter((d) => d?.start && !d.done);
    if (pending.length === 0 && !info.deps.some((d) => builtInfo.get(d)?.failed)) {
      // Nothing to wait for: start at once, so the first render already sees `loading` and the like.
      info.start = run();
    } else {
      info.start = Promise.all(waits).then(run, (error: Error) => {
        throw new Error(`${name} did not start, because a model it depends on failed. ${error.message}`, { cause: error });
      });
    }
    info.start.then(
      () => (info.done = true),
      () => (info.failed = true),
    );
    return info.start;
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

/** Attach a container to an element: it answers injections from inside it and starts at once. */
/** The container an element owns (a view element's `static container`), while it runs. For code outside the
 * framework that has to reach it, such as an app answering its older views from it while they move over. */
export function containerOf(element: Element): Container | undefined {
  for (const container of live) if (container.element === element) return container;
  return undefined;
}

export function attachContainer(element: HTMLElement, module: ContainerModule | undefined, props: object, overrides?: Binding[]): ContainerImpl {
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

/** Collect snapshot() of every live model, keyed by token. */
export function writeSnapshots() {
  const state: Record<string, unknown> = {};
  for (const container of live) {
    for (const b of (container as unknown as { built: Built[] }).built) {
      const snapshot = (b.instance as { snapshot?(): unknown }).snapshot;
      if (snapshot) state[b.token] = JSON.parse(JSON.stringify(snapshot.call(b.instance)));
    }
  }
  writeState(state);
}
