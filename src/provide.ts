// A view model given to the view elements of one class inside an element,
// rather than built by a container: the editor of the file a pane shows,
// the review of the page a tab holds, a panel's own view of a session.
// Whoever made the pane knows which one it is; no container could.

import { InjectEvent } from "./container.ts";
import { metaOf, type ViewElementClass } from "./element.ts";
import type { Dispose } from "./reactivity.ts";

/** Answer every `element` inside `host` (and `host` itself) with `vm`, or
 * with what `vm()` returns when it asks: an element there no longer asks
 * the containers above. Answers until disposed. */
export function provide<VM extends object>(host: Element, element: ViewElementClass<VM, any>, vm: VM | (() => VM)): Dispose {
  const token = metaOf(element)?.token;
  if (!token) throw new Error(`${element.name} was not processed by the Earkeep Vite plugin`);
  const answer = (e: Event) => {
    const event = e as InjectEvent;
    if (event.token !== token || event.handled) return;
    event.instance = typeof vm === "function" ? (vm as () => VM)() : vm;
    event.handled = true;
    e.stopPropagation();
  };
  host.addEventListener(InjectEvent.type, answer);
  return () => host.removeEventListener(InjectEvent.type, answer);
}
