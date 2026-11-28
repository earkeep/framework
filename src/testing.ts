/// <reference path="./virtual.d.ts" />
import "virtual:earkeep/registry";
import { observeMock, reactive } from "./reactivity.ts";
import { flushRenders } from "./scheduler.ts";
import { metaOf, type ComponentClass, type ViewElementClass } from "./element.ts";
import { ContainerImpl, override, type Binding, type Container, type ContainerModule } from "./container.ts";
import { mountStory } from "./stories.ts";
import type { StoriesModule, Story, UIStory } from "./gallery.ts";

export { mountStory };

/** Wait for pending re-renders. */
export async function flush(): Promise<void> {
  await Promise.resolve();
  await flushRenders();
}

function tagOf(view: ComponentClass): string {
  const meta = metaOf(view);
  if (!meta) throw new Error(`${(view as { name: string }).name} was not processed by the Earkeep Vite plugin`);
  return meta.tag;
}

/** Render a view element with a mock ViewModel. The mock is made observable. */
export function render<VM extends object, P extends object>(view: ViewElementClass<VM, P>, vm: VM, props?: P): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const token = metaOf(view)!.token!;
  override(host, [{ token, value: observeMock(vm), __binding: true }]);
  const el = document.createElement(tagOf(view));
  Object.assign(el, props ?? {});
  host.append(el);
  return el;
}

/** The container of a view element, without the DOM. */
export function createContainer(view: ViewElementClass<any, any>, options: { props?: object; overrides?: Binding[] } = {}): Container {
  const module = (view as unknown as { container?: ContainerModule }).container;
  if (!module) throw new Error(`${view.name} has no static container`);
  return new ContainerImpl({ module, props: reactive({ ...(options.props ?? {}) }), overrides: options.overrides });
}

/** One render function per story of a stories module: `const { Empty } = composeStories(stories)`. */
export function composeStories(module: StoriesModule): Record<string, () => Promise<HTMLElement>> {
  const meta = module.default;
  const out: Record<string, () => Promise<HTMLElement>> = {};
  for (const [name, story] of Object.entries(module)) {
    if (name === "default" || !story || typeof story !== "object") continue;
    out[name] = async () => (await mountStory(meta.component, story as Story<object> & UIStory<object>)).element;
  }
  return out;
}

