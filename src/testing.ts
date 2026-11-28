/// <reference path="./virtual.d.ts" />
import "virtual:earkeep/registry";
import { observeMock, reactive } from "./reactivity.ts";
import { flushRenders } from "./scheduler.ts";
import { metaOf, type ComponentClass, type ViewElementClass } from "./element.ts";
import { ContainerImpl, attachContainer, factoryBinding, override, InjectEvent, type Binding, type Container, type ContainerModule } from "./container.ts";
import { registry } from "./internal.ts";
import type { Nested, StoriesModule, Story, UIStory } from "./gallery.ts";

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

async function settle(container?: ContainerImpl) {
  for (let i = 0; i < 3; i++) {
    await container?.whenStarted().catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
    await flush();
  }
}

/** One render function per story of a stories module: `const { Empty } = composeStories(stories)`. */
export function composeStories(module: StoriesModule): Record<string, () => Promise<HTMLElement>> {
  const meta = module.default;
  const out: Record<string, () => Promise<HTMLElement>> = {};
  for (const [name, story] of Object.entries(module)) {
    if (name === "default" || !story || typeof story !== "object") continue;
    out[name] = () => mountStory(meta.component, story as Story<object> & UIStory<object>);
  }
  return out;
}

async function fallbacks(): Promise<Map<string, unknown>> {
  if (!registry.stories) await import("virtual:earkeep/stories");
  const map = new Map<string, unknown>();
  for (const entry of registry.stories ?? []) {
    const mod = entry.module as StoriesModule;
    const token = metaOf(mod.default?.component)?.token;
    if (!token || map.has(token)) continue;
    const order = mod.default.order ?? entry.order;
    const first = order.map((n) => mod[n] as Story<object> | undefined).find((s) => s?.vm);
    if (first) map.set(token, first.vm);
  }
  return map;
}

export async function mountStory(component: ComponentClass, story: Story<object> & UIStory<object>, parent: Element = document.body): Promise<HTMLElement> {
  const view = story.component ?? component;
  const meta = metaOf(view);
  const host = document.createElement("div");
  host.className = "earkeep-story";
  parent.append(host);
  const el = document.createElement(tagOf(view));
  Object.assign(el, story.props ?? {});
  let container: ContainerImpl | undefined;

  if (meta?.kind === "view") {
    const defaults = await fallbacks();
    if (story.container) {
      container = attachContainer(host, registry.root?.module, reactive({}), story.container);
      await container.start();
    } else {
      const bindings: Binding[] = (story.nested ?? []).map((n: Nested) =>
        factoryBinding(metaOf(n.view)!.token!, (props) => observeMock(n.vm(props))),
      );
      const vm = typeof story.vm === "function" ? (story.vm as () => object)() : story.vm;
      if (vm) bindings.unshift({ token: meta.token!, value: observeMock(vm), __binding: true });
      override(host, bindings);
    }
    // Child view elements without a ViewModel fall back to the first story of their own stories module.
    host.addEventListener(InjectEvent.type, (e) => {
      const event = e as InjectEvent;
      if (event.handled || event.error || !defaults.has(event.token)) return;
      event.instance = observeMock(defaults.get(event.token));
      event.handled = true;
      event.stopPropagation();
    });
  }
  host.append(el);
  story.play?.(el);
  await settle(container);
  return el;
}
