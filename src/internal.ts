/** Called by code the Vite plugin generates. Not part of the public API. */
import { computeGetters, observeInstance } from "./reactivity.ts";
import { defineComponent, metaOf, type ComponentMeta } from "./element.ts";
export { compiled as __ekCompiled, htmlCompiled as __ekHtml } from "./template.ts";
import { registerRecipes, TOKEN, type ContainerModule, type Recipe } from "./container.ts";

const INSTRUMENTED = Symbol("earkeep.instrumented");

/** After a class: getters become cached computed values; instances become observable. */
export function __ekObservable(ctor: abstract new (...args: never[]) => object, token?: string) {
  Object.defineProperty(ctor, INSTRUMENTED, { value: true });
  if (token) Object.defineProperty(ctor, TOKEN, { value: token });
  computeGetters(ctor.prototype);
}

/** At the end of every instrumented constructor. The most derived instrumented class does the work. */
export function __ekObserve(instance: object, newTarget: unknown, ctor: unknown) {
  if (newTarget === ctor || !Object.hasOwn(newTarget as object, INSTRUMENTED)) observeInstance(instance);
}

/** After a component class. */
export function __ekComponent(ctor: unknown, meta: ComponentMeta) {
  Object.defineProperty(ctor, INSTRUMENTED, { value: true });
  defineComponent(ctor as never, meta);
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

/** The generated registry: recipes for every class, then every custom element is defined. */
export function __ekRegistry(input: {
  components: CustomElementConstructor[];
  recipes: Recipe[];
  aliases: Record<string, string>;
  root: { tag: string; module: ContainerModule | undefined } | null;
}) {
  registerRecipes(input.recipes, input.aliases);
  registry.root = input.root;
  for (const component of input.components) {
    const tag = metaOf(component)?.tag;
    if (tag && !customElements.get(tag)) customElements.define(tag, component);
  }
}

export function __ekStories(entries: StoriesEntry[]) {
  registry.stories = entries;
}
