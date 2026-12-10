/** Overlays: the instance stores of the container design. One overlay belongs to each view that provides something,
 * is made when the view connects and disposed when it disconnects; the overlays follow the element tree. The one
 * container of an app is the plugin's manifest and this resolver. */
import { observeMock, reactive, withScope, type Dispose } from "./reactivity.ts";
import { flushRenders, reportError } from "./scheduler.ts";
import { isServerRender, serverState, PendingTaskEvent } from "./ssr.ts";
import { SERVER_RENDER } from "./flags.ts";
import { metaOf, type ComponentClass } from "./element.ts";
import { InjectEvent, TOKEN, snapshotSources, writeSnapshots, type Token } from "./container.ts";

/** What a service asks for: a parameter of its constructor or of its constructing function. */
export type OverlayDep = { kind: "token" | "lazy" | "factory" | "started"; token: string } | { kind: "props" };

/** A service as one view provides it, written by the plugin. */
export interface OverlayMember {
  /** A class: its token. A function: `file#name`. */
  token: string;
  label: string;
  kind: "class" | "fn";
  /** Every token it answers: itself or its return type, and the interfaces of that class. */
  provides: string[];
  /** Which of the overlay's modules exports it, and under what name. */
  module: number;
  name: string;
  deps: OverlayDep[];
  /** `static eager`: made and started when the overlay is ready, not on first request. */
  eager?: boolean;
}

export interface OverlaySpec {
  imports: (() => Promise<Record<string, unknown>>)[];
  /** The same modules by their source path, which is how the build manifest names them. */
  files: string[];
  members: OverlayMember[];
}

/** What a test says is real: the class or function to build a member with, or undefined for a member that is not. */
export interface TestContext {
  ctorOf(member: OverlayMember): unknown;
  /** The member as a test builds it, when a fake class takes the place of a service: the same token, with the
   * replacement's way of being made (its kind, its needs). */
  adapt(member: OverlayMember): OverlayMember;
}

const specs = new WeakMap<object, OverlaySpec>();
/** The views that provide a token, to say where something lives when it is asked for off the path. */
const providedBy = new Map<string, Set<string>>();

/** Called by the code the plugin writes after a view that provides something. */
export function registerOverlay(view: ComponentClass, spec: OverlaySpec) {
  specs.set(view, spec);
  // Registered before the element is defined (no tag yet) and again after: the hints need the tag.
  const tag = metaOf(view)?.tag;
  if (tag) for (const m of spec.members) for (const t of m.provides) providedBy.set(t, (providedBy.get(t) ?? new Set()).add(tag));
}

export const overlaySpecOf = (view: unknown): OverlaySpec | undefined => specs.get(view as object);

/** Marks a constructing function with its key, as the class marker does for a class. Called by the plugin's code. */
export function markFunction(fn: object, key: string) {
  Object.defineProperty(fn, TOKEN, { value: key });
}

const display = (token: string) =>
  token
    .slice(token.lastIndexOf("#") + 1)
    .split("/")
    .pop()!;

/** Why a token is not there, and where it lives if some view provides it. */
export function missingHint(token: string): string {
  const tags = providedBy.get(token);
  return tags ? ` ${display(token)} lives in the overlay of ${[...tags].map((t) => `<${t}>`).join(" or ")}, which is not on the path.` : "";
}

/** For the server render: the source modules of the overlays a page drew, by page. Kept on the global object, so a
 * renderer loaded apart from the app's modules (the dev server's) reads the same list. */
const FILES = Symbol.for("earkeep.overlayFiles");
function serverFiles(doc: Document): Set<string> {
  const global = globalThis as Record<symbol, WeakMap<Document, Set<string>> | undefined>;
  const byPage = (global[FILES] ??= new WeakMap());
  let files = byPage.get(doc);
  if (!files) byPage.set(doc, (files = new Set()));
  return files;
}

/** The modules an overlay loaded, kept so the next overlay of the same view is ready at once. */
const loaded = new WeakMap<OverlaySpec, Record<string, unknown>[]>();

class OverlayEvent extends Event {
  static readonly type = "earkeep:overlay" as const;
  overlay: Overlay | null = null;
  constructor() {
    super(OverlayEvent.type, { bubbles: true, composed: true });
  }
}

interface Built {
  instance: object;
  label: string;
  token: string;
  deps: Built[];
  started: boolean;
  start?: Promise<void>;
  scope: Dispose[];
}

/** How a view is asked for the overlay that holds what is built for its props. */
export const PROPS_OVERLAY = Symbol.for("earkeep.propsOverlay");
export const EMPTY_SPEC: OverlaySpec = { imports: [], files: [], members: [] };

const builtInfo = new WeakMap<object, Built>();
/** The views whose asking is being answered, innermost last: what a service taking `Props` is built for. */
const requesters: Element[] = [];
const asking = <T>(requester: Element, answer: () => T): T => {
  requesters.push(requester);
  try {
    return answer();
  } finally {
    requesters.pop();
  }
};
const liveOverlays = new Set<Overlay>();
/** Who is being built, innermost last, for messages. */
const building: string[] = [];
const NONE = Symbol("none");

const isObject = (x: unknown): x is object => (typeof x === "object" && x !== null) || typeof x === "function";

export interface OverlayOptions {
  /** Instances to hand out as they are: a test's fakes. */
  values?: Map<string, unknown>;
  test?: TestContext;
  props?: object;
}

export class Overlay {
  readonly host: Element;
  readonly path: string;
  readonly parent: Overlay | null;
  readonly props: object;
  private readonly spec: OverlaySpec;
  /** The spec's members as this overlay builds them: as written, or as a test adapts them. */
  private readonly list: OverlayMember[];
  private readonly test: TestContext | null;
  private readonly values: Map<string, unknown>;
  private readonly members = new Map<string, OverlayMember>();
  private readonly ctors = new Map<string, unknown>();
  private readonly instances = new Map<string, unknown>();
  private built: Built[] = [];
  private readonly controller = new AbortController();
  private ready = false;
  private disposed = false;
  private loading: Promise<void> | null = null;
  private stopping: Promise<void> | null = null;

  constructor(host: Element, spec: OverlaySpec, options: OverlayOptions = {}) {
    this.host = host;
    this.spec = spec;
    this.props = options.props ?? reactive({});
    this.values = options.values ?? new Map();
    const probe = new OverlayEvent();
    host.parentNode!.dispatchEvent(probe);
    this.parent = probe.overlay;
    this.test = options.test ?? this.parent?.test ?? null;
    const siblings = Array.from((host.parentNode as ParentNode).children).filter((c) => c.localName === host.localName);
    const own = `${host.localName}[${siblings.indexOf(host)}]`;
    this.path = this.parent ? `${this.parent.path}/${own}` : own;
    this.list = this.test ? spec.members.map((m) => this.test!.adapt(m)) : spec.members;
    for (const m of this.list) {
      // A test builds only what it lists real.
      if (this.test && this.test.ctorOf(m) === undefined) continue;
      for (const t of m.provides) this.members.set(t, m);
    }
    host.addEventListener(InjectEvent.type, this.onInject);
    host.addEventListener(OverlayEvent.type, this.onProbe);
    liveOverlays.add(this);
    const modules = loaded.get(spec);
    if (this.test) this.install([]);
    else if (modules) this.install(modules);
    else {
      this.loading = Promise.all(spec.imports.map((load) => load())).then((mods) => {
        loaded.set(spec, mods);
        // Dropped when the view went away meanwhile: nothing is built and nothing starts.
        if (!this.disposed) this.install(mods);
      });
      // Whoever asks is told if it failed; an overlay nobody asked has no one to tell.
      this.loading.catch(() => {});
    }
    if (SERVER_RENDER && isServerRender()) {
      for (const file of spec.files) serverFiles(host.ownerDocument).add(file);
      // The server render waits until it is loaded and started, then writes the state of what it holds.
      const done = this.whenStarted()
        .then(() => flushRenders())
        .then(() => {
          if (isServerRender()) writeSnapshots();
        });
      host.dispatchEvent(new PendingTaskEvent(done));
    }
  }

  private readonly onProbe = (e: Event) => {
    (e as OverlayEvent).overlay ??= this;
  };

  private readonly onInject = (e: Event) => {
    const event = e as InjectEvent;
    if (!this.members.has(event.token) && !this.values.has(event.token)) return;
    event.stopPropagation();
    try {
      // The instance at once when this overlay is loaded, else a promise of it.
      const requester = event.requester;
      event.answer(
        this.ready
          ? asking(requester, () => this.own(event.token))
          : this.loading!.then(() => {
              // The view went away while this loaded (LC-9): nothing is built, and whoever still waits is told.
              if (this.disposed) throw new Error(`<${this.host.localName}> was removed before its services finished loading.`);
              return asking(requester, () => this.own(event.token));
            }),
      );
    } catch (error) {
      event.error = error;
    }
  };

  private install(mods: Record<string, unknown>[]) {
    for (const m of this.list) {
      const ctor = this.test ? this.test.ctorOf(m) : mods[m.module][m.name];
      if (ctor !== undefined) this.ctors.set(m.token, ctor);
    }
    this.ready = true;
    // What nothing asks for but the app runs.
    for (const m of this.list) {
      if (!m.eager || !this.ctors.has(m.token)) continue;
      try {
        this.held(m, this);
      } catch (error) {
        reportError(error, this.host as HTMLElement);
      }
    }
  }

  /** The instance of `token` this overlay holds, or NONE when it holds none. */
  own(token: string): unknown {
    if (this.values.has(token)) return this.values.get(token);
    const m = this.members.get(token);
    if (!m) return NONE;
    // A service that takes Props is built for the view that asked, and lives and dies with it.
    const requester = requesters.at(-1) as unknown as Record<symbol, () => Overlay> | undefined;
    const home = requester && m.deps.some((d) => d.kind === "props") ? requester[PROPS_OVERLAY]() : this;
    return home.held(m, this);
  }

  /** `token` for something this overlay builds: from here, else from the overlays above, else from whatever above
   * answers an injection (provide(), a story's host). */
  resolve(token: string): unknown {
    for (let o: Overlay | null = this; o; o = o.parent) {
      const found = o.own(token);
      if (found !== NONE) return found;
    }
    const event = new InjectEvent(token as Token, this.host as HTMLElement);
    // From the host itself: what provide() put on it answers its own needs too (its overlay ignores a token it does not build).
    this.host.dispatchEvent(event);
    if (event.error) throw event.error;
    if (event.handled && !event.pending) return event.instance;
    const chain = [`<${this.host.localName}>`, ...building].join(" → ");
    throw new Error(`${chain} → ${display(token)}: nothing on the path provides it.${missingHint(token)}`);
  }

  /** The nearest overlay above (or this) that builds `token`. */
  private owner(token: string): Overlay | undefined {
    for (let o: Overlay | null = this; o; o = o.parent) if (o.members.has(token)) return o;
    return undefined;
  }

  /** The instance of `m` this overlay holds, made by `maker` (the overlay that provides it) when it holds none yet. */
  private held(m: OverlayMember, maker: Overlay): unknown {
    if (this.instances.has(m.token)) return this.instances.get(m.token);
    const [instance, deps] = maker.build(m, this.props);
    this.instances.set(m.token, instance);
    // An instance a provider returns that is already tracked (a function handing out a service under a second token) is started once.
    if (isObject(instance) && !builtInfo.has(instance)) this.track(instance, m, deps);
    return instance;
  }

  /** Make a service, with its parameters resolved from this overlay upward. */
  private build(m: OverlayMember, props: object): [unknown, Built[]] {
    if (building.includes(m.label))
      throw new Error(
        `Dependency cycle: ${[...building.slice(building.indexOf(m.label)), m.label].join(" → ")}. Inject Lazy<T> to break it.`,
      );
    building.push(m.label);
    try {
      const deps: Built[] = [];
      const note = (value: unknown) => {
        const info = isObject(value) ? builtInfo.get(value) : undefined;
        if (info) deps.push(info);
        return value;
      };
      const args = m.deps.map((d): unknown => {
        switch (d.kind) {
          case "props":
            return props;
          case "token":
            return note(this.resolve(d.token));
          case "started": {
            const value = note(this.resolve(d.token));
            return { instance: value, started: (isObject(value) && builtInfo.get(value)?.start) || Promise.resolve() };
          }
          case "lazy": {
            let value: unknown = NONE;
            const requester = requesters.at(-1);
            const get = () => (value === NONE ? (value = this.resolve(d.token)) : value);
            return { get: requester ? () => asking(requester, get) : get };
          }
          case "factory": {
            const owner = this.owner(d.token);
            if (!owner)
              throw new Error(`${m.label} needs Factory<${display(d.token)}>, which nothing on the path provides.${missingHint(d.token)}`);
            const member = owner.members.get(d.token)!;
            return { create: (p: object) => owner.build(member, reactive({ ...p }))[0] };
          }
        }
      });
      const make = this.ctors.get(m.token) as (...a: unknown[]) => unknown;
      const made = m.kind === "class" ? new (make as unknown as new (...a: unknown[]) => object)(...args) : observeMock(make(...args));
      return [made, deps];
    } finally {
      building.pop();
    }
  }

  /** Remember an instance this overlay made: restore its server state and start it. */
  private track(instance: object, m: OverlayMember, deps: Built[]) {
    const info: Built = { instance, label: m.label, token: m.token, deps, started: false, scope: [] };
    builtInfo.set(instance, info);
    this.built.push(info);
    const restore = (instance as { restore?(state: unknown): void }).restore;
    const state = SERVER_RENDER ? serverState() : null;
    const key = `${this.path}::${m.token}`;
    if (restore && state && key in state) restore.call(instance, state[key]);
    this.startOne(info);
  }

  /** Its dependencies were made, so started, before it: start() is called after theirs, awaiting none of them. */
  private startOne(info: Built) {
    const start = (info.instance as { start?(signal: AbortSignal): unknown }).start;
    if (!start) return;
    info.started = true;
    let result: unknown;
    try {
      result = withScope(info.scope, () => start.call(info.instance, this.controller.signal));
    } catch (error) {
      result = Promise.reject(error);
    }
    info.start = Promise.resolve(result as void).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      const failure = new Error(`${info.label}.start() failed: ${message}`, { cause: error });
      reportError(failure, this.host as HTMLElement);
      throw failure;
    });
    info.start.catch(() => {});
  }

  /** Resolves once the overlay is loaded and every start() of it has finished, including ones begun meanwhile. */
  async whenStarted(): Promise<void> {
    await this.loading?.catch(() => {});
    let count = -1;
    while (count !== this.built.length) {
      count = this.built.length;
      await Promise.all(this.built.map((b) => b.start?.catch(() => {})));
    }
  }

  /** The state of every instance that has a `snapshot()`, keyed by this overlay's path and the token. */
  snapshots(into: Record<string, unknown>) {
    for (const b of this.built) {
      const snapshot = (b.instance as { snapshot?(): unknown }).snapshot;
      if (snapshot) into[`${this.path}::${b.token}`] = JSON.parse(JSON.stringify(snapshot.call(b.instance)));
    }
  }

  /** Stop its instances, dependents first: the reverse of the order they were made in. */
  dispose(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.disposed = true;
    this.controller.abort();
    this.host.removeEventListener(InjectEvent.type, this.onInject);
    this.host.removeEventListener(OverlayEvent.type, this.onProbe);
    liveOverlays.delete(this);
    const built = [...this.built].reverse();
    this.stopping = (async () => {
      for (const info of built) {
        info.scope.forEach((dispose) => dispose());
        info.scope.length = 0;
        // Gone with its overlay: an object handed out again later is built, started and stopped afresh.
        builtInfo.delete(info.instance);
        if (!info.started) continue;
        try {
          await (info.instance as { stop?(): unknown }).stop?.();
        } catch (error) {
          reportError(error, this.host as HTMLElement);
        }
      }
      this.instances.clear();
      this.built = [];
    })();
    return this.stopping;
  }
}

/** What the overlays at or under `host` hold for `token`: for a test to read what a mounted tree built. */
export function instanceUnder(host: Element, token: string): unknown {
  for (const overlay of overlaysUnder(host)) {
    const found = overlay.own(token);
    if (found !== NONE) return found;
  }
  return undefined;
}

/** The overlays of `host` and of the views inside it. */
export function overlaysUnder(host: Element): Overlay[] {
  return [...liveOverlays].filter((overlay) => host.contains(overlay.host));
}

snapshotSources.add((state) => {
  for (const overlay of liveOverlays) if (overlay.host.ownerDocument === document) overlay.snapshots(state);
});
