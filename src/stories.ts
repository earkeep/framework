/** Mounting stories: shared by composeStories and the gallery. */
import { observeMock } from "./reactivity.ts";
import { flushRenders } from "./scheduler.ts";
import { metaOf, type ComponentClass } from "./element.ts";
import { InjectEvent } from "./container.ts";
import { registry, type StoriesEntry } from "./internal.ts";
import type { Meta, Nested, StoriesModule, Story, UIStory } from "./gallery.ts";

export type AnyStory = Story<object> & UIStory<object>;

export interface MountedStory {
  /** The story's component element. */
  element: HTMLElement;
  /** The element the story is mounted in, which holds its bindings. */
  host: HTMLElement;
  /** Remove the story. */
  dispose(): void;
}

function tagOf(view: ComponentClass): string {
  const meta = metaOf(view);
  if (!meta) throw new Error(`${(view as { name: string }).name} was not processed by the Earkeep Vite plugin`);
  return meta.tag;
}

/** Answer the views under `host` that ask for `token` with what `make` builds for the element that asks. */
function answer(host: Element, token: string, make: (requester: HTMLElement) => unknown) {
  host.addEventListener(InjectEvent.type, (e) => {
    const event = e as InjectEvent;
    if (event.token !== token || event.handled) return;
    event.instance = make(event.requester);
    event.handled = true;
    event.stopPropagation();
  });
}

const PROPS = Symbol.for("earkeep.props");

async function settle() {
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setTimeout(r, 0));
    await Promise.resolve();
    await flushRenders();
  }
}

async function fallbacks(): Promise<Map<string, unknown>> {
  if (!registry.stories) await import("virtual:earkeep/stories");
  const map = new Map<string, unknown>();
  // The stories module, once loaded, has registered its list.
  for (const entry of registry.stories!) {
    const mod = entry.module as StoriesModule;
    const token = metaOf(mod.default?.component)?.token;
    if (!token || map.has(token)) continue;
    const first = storyNames(entry)
      .map((n) => mod[n] as Story<object> | undefined)
      .find((s) => s?.vm);
    if (first) map.set(token, first.vm);
  }
  return map;
}

/** Story names of a stories module, in the order the canvas shows them when there are no rows. */
export function storyNames(entry: StoriesEntry): string[] {
  const mod = entry.module as StoriesModule;
  const all = entry.order.filter((n) => n !== "default" && mod[n] && typeof mod[n] === "object");
  const order = (mod.default as Meta<ComponentClass> | undefined)?.order;
  if (!order) return all;
  return [...order.filter((n) => all.includes(n)), ...all.filter((n) => !order.includes(n))];
}

export async function mountStory(component: ComponentClass, story: AnyStory, parent: Element = document.body): Promise<MountedStory> {
  if (story.mount) return story.mount(parent);
  const view = story.component ?? component;
  const meta = metaOf(view);
  const host = document.createElement("div");
  host.className = "earkeep-story";
  parent.append(host);
  const el = document.createElement(tagOf(view));
  Object.assign(el, story.props ?? {});

  if (meta?.kind === "view") {
    const defaults = await fallbacks();
    // What the story gives each nested view: built for the element that asks, from its props.
    for (const n of story.nested ?? ([] as Nested[])) {
      answer(host, metaOf(n.view)!.token!, (requester) => observeMock(n.vm((requester as unknown as Record<symbol, object>)[PROPS])));
    }
    const vm = typeof story.vm === "function" ? (story.vm as () => object)() : story.vm;
    if (vm) answer(host, meta.token!, () => observeMock(vm));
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
  const cleanup = story.play?.(el);
  await settle();
  return {
    element: el,
    host,
    dispose() {
      if (typeof cleanup === "function") cleanup();
      host.remove();
    },
  };
}
