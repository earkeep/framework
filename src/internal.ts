/** Called by code the Vite plugin generates. Not part of the public API. */
import { computeGetters, observeInstance } from "./reactivity.ts";
import { META, defineComponent, metaOf, refreshLive, type ComponentMeta } from "./element.ts";
export { compiled as __ekCompiled, htmlCompiled as __ekHtml } from "./template.ts";
export { registerOverlay as __ekOverlay, markFunction as __ekFn } from "./overlay.ts";
import { registerMaker, registerMakers, TOKEN, type ContainerModule, type Make } from "./container.ts";
import { HOT } from "./flags.ts";

const INSTRUMENTED = Symbol("earkeep.instrumented");
/** Names of readonly fields, the class's and its bases'. */
const READONLY = Symbol("earkeep.readonly");

/** Names of declared fields, the class's and its bases'. */
const FIELDS = Symbol("earkeep.fields");

function setReadonly(ctor: object, names: readonly string[] | undefined, fields?: readonly string[]) {
  const parent = Object.getPrototypeOf(ctor) as Record<symbol, unknown> | null;
  const inherited = parent?.[READONLY] as Set<string> | undefined;
  if (names?.length || inherited)
    Object.defineProperty(ctor, READONLY, { value: new Set([...(inherited ?? []), ...(names ?? [])]), configurable: true });
  // The list is complete when the base class declares no fields of its own (it is not instrumented) or
  // has a complete list. Otherwise instances are inspected one by one.
  if (fields) {
    const base = parent && Object.hasOwn(parent, INSTRUMENTED) ? (parent[FIELDS] as string[] | undefined) : [];
    if (base) Object.defineProperty(ctor, FIELDS, { value: [...new Set([...base, ...fields])], configurable: true });
  }
}

type AnyClass = abstract new (...args: never[]) => object;

/** The first class seen for each token or tag, and the source of the module it came from. Hot updates patch it
 * instead of replacing it. */
const canonical = new Map<string, AnyClass>();
const sourceOf = new Map<string, string>();

/** The module whose classes are being defined: set by the plugin's code around them in the dev server. */
let current: { source: string; swappable: boolean } | null = null;

/** Before a module's classes, in the dev server: a hash of its source, and whether its classes can be patched in
 * place (they cannot when they use #private names). */
export function __ekModule(source: string | null, swappable = true) {
  current = source === null ? null : { source, swappable };
}

/** Copy methods, getters and statics of a re-executed class onto the one already in use. */
function patch(target: AnyClass, source: AnyClass) {
  const skipStatic = new Set<PropertyKey>(["prototype", "length", "name", INSTRUMENTED, TOKEN, META]);
  for (const [to, from, skip] of [
    [target.prototype, source.prototype, new Set<PropertyKey>(["constructor"])],
    [target, source, skipStatic],
  ] as const) {
    for (const key of Reflect.ownKeys(to))
      if (!skip.has(key) && !Reflect.getOwnPropertyDescriptor(from, key)) delete (to as Record<PropertyKey, unknown>)[key];
    for (const key of Reflect.ownKeys(from))
      if (!skip.has(key)) Object.defineProperty(to, key, Reflect.getOwnPropertyDescriptor(from, key)!);
  }
}

let refreshQueued = false;
function hotSwap<C extends AnyClass>(key: string, ctor: C): C {
  const previous = canonical.get(key);
  if (!previous) {
    canonical.set(key, ctor);
    if (current) sourceOf.set(key, current.source);
    return ctor;
  }
  if (previous === ctor) return ctor;
  // A module can run again without changing, when a module it imports changed: keep the class in use.
  if (current && sourceOf.get(key) === current.source) return previous as C;
  if (current) sourceOf.set(key, current.source);
  if (current && !current.swappable) {
    location.reload();
    return previous as C;
  }
  patch(previous, ctor);
  if (!refreshQueued) {
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      refreshLive();
    });
  }
  return previous as C;
}

/** After a class: getters become cached computed values; instances become observable. Returns the class to use. */
export function __ekObservable<C extends AnyClass>(ctor: C, token?: string, readonly?: string[], fields?: string[]): C {
  Object.defineProperty(ctor, INSTRUMENTED, { value: true });
  setReadonly(ctor, readonly, fields);
  if (token) Object.defineProperty(ctor, TOKEN, { value: token });
  computeGetters(ctor.prototype);
  return HOT && token ? hotSwap(`class:${token}`, ctor) : ctor;
}

/** At the end of every instrumented constructor. The most derived instrumented class does the work. */
export function __ekObserve(instance: object, newTarget: unknown, ctor: unknown) {
  if (newTarget === ctor || !Object.hasOwn(newTarget as object, INSTRUMENTED)) {
    const target = newTarget as Record<symbol, unknown>;
    observeInstance(instance, target[READONLY] as Set<string> | undefined, target[FIELDS] as string[] | undefined);
  }
}

/** After a component class. Returns the class to use. */
export function __ekComponent<C extends AnyClass>(ctor: C, meta: ComponentMeta, readonly?: string[], fields?: string[]): C {
  Object.defineProperty(ctor, INSTRUMENTED, { value: true });
  setReadonly(ctor, readonly, fields);
  defineComponent(ctor as never, meta);
  const use = HOT ? hotSwap(`element:${meta.token ?? ""}:${metaOf(ctor)?.tag ?? meta.tag}`, ctor) : ctor;
  define(use as unknown as CustomElementConstructor);
  return use;
}

/** After a class the containers may build, in its own module: how to build it. Only with lazy elements, where
 * the registry does not import every class; the module is loaded by what depends on it. */
export function __ekMake(token: string, make: Make) {
  registerMaker(token, make);
}

/** Elements loaded before the registry ran, defined once it has. */
const pending: CustomElementConstructor[] = [];
let ready = false;

/** Define an element as soon as the registry has run: an element defined in the page connects at once, and asks
 * for its ViewModel, which needs the wiring the registry holds. */
function define(ctor: CustomElementConstructor) {
  if (!ready) return void pending.push(ctor);
  const tag = metaOf(ctor)?.tag;
  if (tag && !customElements.get(tag)) customElements.define(tag, ctor);
}

export interface StoriesEntry {
  file: string;
  module: Record<string, unknown>;
  order: string[];
}

interface RegistryState {
  root: { tag: string; module: ContainerModule | undefined } | null;
  stories: StoriesEntry[] | null;
}

export const registry: RegistryState = { root: null, stories: null };

/** The generated registry: how to build every class, then every custom element is defined. */
export function __ekRegistry(input: {
  components: CustomElementConstructor[];
  make: Record<string, Make>;
  perElement: string[];
  builds: Record<string, string[]>;
  aliases: Record<string, string>;
  root: { tag: string; module: ContainerModule | undefined } | null;
}) {
  registerMakers(input.make, input.perElement, input.aliases, input.builds);
  registry.root = input.root;
  ready = true;
  // The components the registry imported defined themselves as their modules ran, waiting for this.
  for (const component of [...input.components, ...pending.splice(0)]) define(component);
}

const storiesListeners = new Set<() => void>();

/** Called when the stories change (a hot update of a stories file). */
export function onStoriesChange(listener: () => void): () => void {
  storiesListeners.add(listener);
  return () => storiesListeners.delete(listener);
}

export function __ekStories(entries: StoriesEntry[]) {
  const changed = registry.stories !== null;
  registry.stories = entries;
  if (changed) for (const listener of storiesListeners) listener();
}
