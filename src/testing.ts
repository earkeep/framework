/// <reference path="./virtual.d.ts" />
import "virtual:earkeep/registry";
import { observeMock, reactive } from "./reactivity.ts";
import { flushRenders } from "./scheduler.ts";
import { metaOf, type ComponentClass, type ViewElementClass } from "./element.ts";
import { ContainerImpl, InjectEvent, NOT_FOUND, override, type Binding, type Container, type ContainerModule } from "./container.ts";
import { mountStory } from "./stories.ts";
import type { StoriesModule, Story, UIStory } from "./gallery.ts";

export { mountStory };
export { fake, testServices, mount, container, story } from "./fakes.ts";
export type { Entries, StoryEntries, Fake, TestServices, Mounted, Provider } from "./fakes.ts";

/** A plain object made observable in place: a mock the test or story
 * changes itself, with the view following. (A mock handed to `render` is
 * made observable already.) */
export function mock<T extends object>(value: T): T {
  return observeMock(value);
}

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

/** Render a view element with a mock ViewModel. The mock is made observable.
 * @deprecated `mount(View, { real, fakes })` builds the view over fakes of the services it reaches. */
export function render<VM extends object, P extends object>(view: ViewElementClass<VM, P>, vm: VM, props?: P): HTMLElement {
  const tag = tagOf(view);
  const host = document.createElement("div");
  document.body.append(host);
  const token = metaOf(view)!.token!;
  override(host, [{ token, value: observeMock(vm), __binding: true }]);
  const el = document.createElement(tag);
  Object.assign(el, props ?? {});
  host.append(el);
  return el;
}

/** The container of a view element, without the DOM.
 * @deprecated `container(View, { real, fakes })` builds the overlays of a view without the DOM. */
export function createContainer(view: ViewElementClass<any, any>, options: { props?: object; overrides?: Binding[] } = {}): Container {
  const module = (view as unknown as { container?: ContainerModule }).container;
  if (!module) throw new Error(`${view.name} has no static container`);
  return new ContainerImpl({ module, props: reactive({ ...(options.props ?? {}) }), overrides: options.overrides });
}

/** @deprecated Mount the views with `mount`, `story` or `container` from this module.
 *
 * Answer the view elements under `host` from `container` (one made by
 * `createContainer`, without the DOM), as the element linking it would:
 * a test or a story mounts views under a container it also reads models
 * from. Returns how to stop. */
export function serve(host: Element, container: Container): () => void {
  const impl = container as ContainerImpl;
  const onInject = (e: Event) => {
    const event = e as InjectEvent;
    try {
      const result = impl.handle(event.token as string, event.requester as HTMLElement | null);
      if (result === NOT_FOUND) return;
      event.instance = result;
      event.handled = true;
    } catch (error) {
      event.error = error;
    }
    event.stopPropagation();
  };
  host.addEventListener(InjectEvent.type, onInject);
  return () => host.removeEventListener(InjectEvent.type, onInject);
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
