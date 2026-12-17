/// <reference path="./virtual.d.ts" preserve="true" />
/** Stories and tests: fake by default, real by choice. A story or test container holds only what is listed:
 * `real` names production services to run, `fakes` takes the place of production services, `services` loads both
 * from test services. Everything a view reaches must be supplied, and every entry must be reached. */
import manifest from "virtual:earkeep/manifest";
import "virtual:earkeep/registry";
import { observeMock } from "./reactivity.ts";
import { flushRenders } from "./scheduler.ts";
import { metaOf, type ComponentClass } from "./element.ts";
import { tokenOf } from "./container.ts";
import { makeDiv } from "./detached.ts";
import { Overlay, instanceUnder, overlaysUnder, type OverlayDep, type OverlayMember, type TestContext } from "./overlay.ts";

type AnyFn = (...args: never[]) => unknown;
type AnyClass = abstract new (...args: never[]) => object;
/** A class, a constructing function (`backend`), or a services module (`import * as files`). */
export type Provider = AnyClass | AnyFn | object;

export interface Fake {
  /** What the fake takes the place of: a provider, or the token of an interface. */
  readonly original: Provider | string;
  /** A value, a class (built, with the needs it has), or a services module (its services are built). */
  readonly replacement: unknown;
}

/** The `real` and `fakes` of a services module, shared by stories and tests. */
export interface TestServices {
  readonly real: readonly Provider[];
  readonly fakes: readonly Fake[];
}

export function testServices(services: { real?: Provider[]; fakes?: Fake[] }): TestServices {
  return { real: services.real ?? [], fakes: services.fakes ?? [] };
}

/** `fake(original, replacement)`; or `fake<T>(replacement)` for an interface T, which the Vite plugin rewrites to
 * `fake("<token of T>", replacement)`. */
export function fake<T>(replacement: T): Fake;
export function fake(original: Provider | string, replacement: unknown): Fake;
export function fake(...args: unknown[]): Fake {
  if (args.length < 2) throw new Error("fake<T>(value) needs the Earkeep Vite plugin, which names T: was this file processed by it?");
  return { original: args[0] as Provider, replacement: args[1] };
}

export interface Entries<P extends object = object> {
  services?: readonly TestServices[];
  real?: readonly Provider[];
  fakes?: readonly Fake[];
  props?: Partial<P>;
}

export interface StoryEntries<P extends object = object> extends Entries<P> {
  layout?: "inline" | "fullscreen" | "page";
  /** Once the view has loaded and rendered: read what the tree built, and drive it. */
  after?(mounted: { get: Mounted["get"]; element: HTMLElement }): void | Promise<void>;
}

type PropsOf<V> = V extends abstract new () => { "~types"?: { props: infer P } } ? (P extends object ? P : object) : object;

const isModule = (x: unknown): x is Record<string, unknown> => Object.prototype.toString.call(x) === "[object Module]";
const display = (token: string) => token.slice(token.lastIndexOf("#") + 1);

interface Member {
  key: string;
  ctor: unknown;
}

const unknownService = (what: string) =>
  new Error(`${what} is not a service the Earkeep Vite plugin knows: is it exported by a services file or provided by a view?`);

/** The services a provider stands for: a class or function, or everything a module exports that is one. */
function membersOf(entry: Provider): Member[] {
  const one = (x: unknown): Member[] => {
    const key = tokenOf(x);
    if (!key || !manifest.services[key]) return [];
    return [{ key, ctor: x }];
  };
  const found = isModule(entry) ? Object.values(entry).flatMap(one) : one(entry);
  if (!found.length) throw unknownService(isModule(entry) ? "A module" : (entry as { name?: string }).name || "A function");
  return found;
}

const label = (entry: Provider | string, members: Member[]) => {
  if (typeof entry === "string") return display(entry);
  if (!isModule(entry)) return manifest.services[members[0].key].name;
  const names = members.slice(0, 3).map((m) => manifest.services[m.key].name);
  return `module [${names.join(", ")}${members.length > 3 ? ", …" : ""}]`;
};

/** What the manifest knows produces `token` in production, for a message. */
const production = (token: string) => Object.values(manifest.services).find((s) => s.provides.includes(token))?.name ?? "nothing";

interface RealEntry {
  entry: Provider;
  members: Member[];
  own: boolean;
  hit: boolean;
}
interface FakeEntry {
  fake: Fake;
  /** The services the original stands for (none for a token). */
  members: Member[];
  /** Every token it takes the place of: the original's token, or what each of its services provides. */
  slots: Set<string>;
  own: boolean;
  hit: boolean;
  /** A replacement that is built: its services. */
  built: Member[];
}

export interface Plan {
  /** The constructors to build each real service with, by service key. */
  readonly real: Map<string, unknown>;
  /** The instances that stand in for a token. */
  readonly values: Map<string, unknown>;
  /** The services (real, or built fakes) that live in the test's own overlay: those no view in the tree provides. */
  readonly root: OverlayMember[];
  /** A class that takes the place of a service some view provides, by that service's key: built in that view's overlay. */
  readonly adapt: Map<string, OverlayMember>;
}

const memberOf = (key: string, module = 0, name = ""): OverlayMember => {
  const s = manifest.services[key];
  return {
    token: key,
    label: s.name,
    kind: s.kind,
    provides: s.provides,
    module,
    name,
    // An unresolved parameter is the plugin's error for a service a view provides: none reaches a test.
    deps: s.deps as OverlayDep[],
    ...(s.eager ? { eager: true } : {}),
  };
};

/** `views` is false for a container with no DOM: no view of the tree provides anything, so everything is the test's own. */
export function plan(view: ComponentClass, entries: Entries, views = true): Plan {
  const meta = metaOf(view);
  const tag = meta && (meta.view ?? meta.tag);
  const viewName = (view as { name: string }).name;
  if (!tag || !manifest.views[tag]) throw new Error(`${viewName} was not processed by the Earkeep Vite plugin`);
  const shared = entries.services ?? [];
  const ownReal: RealEntry[] = (entries.real ?? []).map((entry) => ({ entry, members: membersOf(entry), own: true, hit: false }));
  const sharedReal: RealEntry[] = shared
    .flatMap((s) => s.real)
    .map((entry) => ({ entry, members: membersOf(entry), own: false, hit: false }));
  const toFake = (f: Fake, own: boolean): FakeEntry => {
    const members = typeof f.original === "string" ? [] : membersOf(f.original);
    const slots = new Set(typeof f.original === "string" ? [f.original] : members.flatMap((m) => manifest.services[m.key].provides));
    // A class or a services module that replaces is built, with the needs it has; any other replacement is a value.
    const r = f.replacement;
    const built = tokenOf(r) !== undefined || isModule(r) ? membersOf(r as Provider) : [];
    return { fake: f, members, slots, own, hit: false, built };
  };
  const ownFakes = (entries.fakes ?? []).map((f) => toFake(f, true));
  const sharedFakes = shared.flatMap((s) => s.fakes).map((f) => toFake(f, false));
  const errors: string[] = [];

  // The same service in both of a story's own lists.
  for (const r of ownReal)
    for (const f of ownFakes) {
      const both = r.members.filter((m) => manifest.services[m.key].provides.some((t) => f.slots.has(t)));
      if (both.length && !isModule(r.entry) && !isModule(f.fake.original))
        errors.push(`${manifest.services[both[0].key].name} is in both real and fakes`);
    }

  // Own entries win over what test services list: a real that a fake takes the place of is left out, and a fake
  // that an own real takes the place of.
  const fakes = [
    ...sharedFakes.filter(
      (s) => !ownReal.some((r) => r.members.some((m) => manifest.services[m.key].provides.some((t) => s.slots.has(t)))),
    ),
    ...ownFakes,
  ];
  const faked = (m: Member) => fakes.some((f) => manifest.services[m.key].provides.some((t) => f.slots.has(t)));
  const reals = [...sharedReal, ...ownReal];
  // The service that stands for each token: the fakes first, a later entry before an earlier one.
  const bySlot = new Map<string, FakeEntry>();
  for (const f of fakes) for (const t of f.slots) bySlot.set(t, f);
  const realFor = new Map<string, { entry: RealEntry; member: Member }>();
  for (const r of reals)
    for (const m of r.members) if (!faked(m)) for (const t of manifest.services[m.key].provides) realFor.set(t, { entry: r, member: m });

  // What the view reaches: the view models of the elements in its template, and what each service takes.
  const reached = new Set<string>();
  const realKeys = new Map<string, unknown>();
  const builtFakes = new Map<string, unknown>();
  const missing: string[] = [];
  const seen = new Set<string>();
  const follow = (key: string, chain: string[]) => {
    for (const d of manifest.services[key].deps) if (d.kind !== "props" && d.kind !== "unresolved") visit(d.token, chain);
  };
  function visit(token: string, chain: string[]) {
    if (seen.has(token)) return;
    seen.add(token);
    reached.add(token);
    const here = [...chain, display(token)];
    const f = bySlot.get(token);
    if (f) {
      f.hit = true;
      for (const m of f.built) {
        builtFakes.set(m.key, m.ctor);
        follow(m.key, here);
      }
      return;
    }
    const r = realFor.get(token);
    if (r) {
      r.entry.hit = true;
      realKeys.set(r.member.key, r.member.ctor);
      follow(r.member.key, here);
      return;
    }
    missing.push(`${here.join(" → ")}:\n    not real, not faked (production: ${production(token)})`);
  }
  const inTree = new Set<string>();
  const walked = new Set<string>();
  const walk = (t: string, chain: string[]) => {
    if (walked.has(t)) return;
    walked.add(t);
    const v = manifest.views[t];
    for (const key of v.provides) inTree.add(key);
    // An element with no declaration has its view model provided from outside (an external one).
    if (v.declared && v.vm) visit(v.vm, [...chain, v.name]);
    for (const child of v.children) walk(child, [...chain, v.name]);
  };
  walk(tag, []);
  // A started service nothing asks for is a root as well.
  for (const r of reals)
    for (const m of r.members) {
      const s = manifest.services[m.key];
      if (s.eager && !faked(m)) visit(s.provides[0], ["eager"]);
    }

  for (const r of ownReal) if (!r.hit) errors.push(`real: ${label(r.entry, r.members)} is not reached by ${viewName}`);
  for (const f of ownFakes) if (!f.hit) errors.push(`fakes: ${label(f.fake.original, f.members)} is not reached by ${viewName}`);
  errors.unshift(...missing);
  if (errors.length) throw new Error(`${viewName}: ${errors.length} problem${errors.length > 1 ? "s" : ""}\n  ${errors.join("\n  ")}`);

  const values = new Map<string, unknown>();
  for (const f of fakes) if (f.hit && !f.built.length) for (const t of f.slots) values.set(t, observeMock(f.fake.replacement));
  const real = new Map([...realKeys, ...builtFakes]);
  // A class that takes the place of a service a view provides is built in that view's overlay, as that service.
  const adapt = new Map<string, OverlayMember>();
  if (views)
    for (const f of fakes) {
      const stand = f.hit ? f.built.find((b) => manifest.services[b.key].provides.some((t) => f.slots.has(t))) : undefined;
      if (!stand) continue;
      for (const key of inTree) {
        const original = manifest.services[key];
        if (!original.provides.some((t) => f.slots.has(t))) continue;
        const made = memberOf(stand.key);
        adapt.set(key, { ...made, token: key, provides: [...new Set([...original.provides, ...made.provides])] });
        real.set(key, stand.ctor);
        real.delete(stand.key);
      }
    }
  // Real services a view of the tree provides are built in its overlay; the others in the test's own.
  const root = [...real.keys()].filter((k) => !views || !inTree.has(k)).map((k) => memberOf(k));
  return { real, values, root, adapt };
}

export interface Mounted<V extends HTMLElement = HTMLElement> {
  readonly element: V;
  readonly host: HTMLElement;
  /** What the tree built for a class or a token: in the overlay of a view that provides it, else in the test's. */
  get<T>(token: (abstract new (...args: never[]) => T) | string): T;
  /** Wait for the services to load and start, and for the renders they cause. */
  settle(): Promise<void>;
  dispose(): void;
}

function build(view: ComponentClass, entries: Entries, parent: Element, views = true) {
  const p = plan(view, entries, views);
  const host = makeDiv();
  host.className = "earkeep-story";
  parent.append(host);
  const context: TestContext = { ctorOf: (m) => p.real.get(m.token), adapt: (m) => p.adapt.get(m.token) ?? m };
  const overlay = new Overlay(host, { imports: [], files: [], members: p.root }, { values: p.values, test: context });
  const get = <T>(token: (abstract new (...args: never[]) => T) | string): T => {
    const t = typeof token === "string" ? token : tokenOf(token)!;
    const found = instanceUnder(host, t);
    if (found === undefined)
      throw new Error(`the tree built no ${typeof token === "string" ? display(t) : (manifest.services[t]?.name ?? t)}`);
    return found as T;
  };
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await Promise.all(overlaysUnder(host).map((o) => o.whenStarted()));
      await new Promise((r) => setTimeout(r, 0));
      await flushRenders();
    }
  };
  const dispose = () => {
    host.remove();
    void overlay.dispose();
  };
  return { host, get, settle, dispose };
}

/** Mount a view over what is listed, wait until it has loaded, and hand back what it built. */
export async function mount<V extends ComponentClass>(
  view: V,
  entries: Entries<PropsOf<V>> = {},
  parent: Element = document.body,
): Promise<Mounted<InstanceType<V>>> {
  const b = build(view, entries, parent);
  const element = document.createElement(metaOf(view)!.tag) as InstanceType<V>;
  Object.assign(element, entries.props ?? {});
  b.host.append(element);
  await b.settle();
  return { element, host: b.host, get: b.get, settle: b.settle, dispose: b.dispose };
}

/** A container with no DOM views: what the services of a view reach, built in the test's own overlay. It needs no
 * document: a node test builds it over a detached stand-in. */
export function container(view: ComponentClass, entries: Entries = {}) {
  const b = build(view, entries, makeDiv(), false);
  return { get: b.get, settle: b.settle, dispose: b.dispose };
}

/** A story of a view over what is listed: for the gallery, which mounts it with `mount`. */
export function story<V extends ComponentClass>(view: V, entries: StoryEntries<PropsOf<V>> = {}) {
  return {
    layout: entries.layout ?? ("fullscreen" as const),
    // What a story of a view element has: the props it is mounted with, which `mount` takes from the entries.
    props: (entries.props ?? {}) as object,
    async mount(parent: Element) {
      const mounted = await mount(view, entries, parent);
      await entries.after?.({ get: mounted.get, element: mounted.element });
      return mounted;
    },
  };
}
