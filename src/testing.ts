/// <reference path="./virtual.d.ts" />
import "virtual:earkeep/registry";
import { observeMock } from "./reactivity.ts";
import { flushRenders } from "./scheduler.ts";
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
