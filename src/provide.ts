// A view model given to the view elements of one class inside an element,
// rather than built by a container: the editor of the file a pane shows,
// the review of the page a tab holds, a panel's own view of a session.
// Whoever made the pane knows which one it is; no container could.

import { InjectEvent } from "./container.ts";
import { metaOf, type ViewElementClass } from "./element.ts";
import { observeMock, type Dispose } from "./reactivity.ts";

/** Answer every `element` inside `host` (and `host` itself) with `vm`, or
 * with what `vm()` returns when it asks: an element there no longer asks
 * the containers above. Answers until disposed. */
export function provide<VM extends object>(host: Element, element: ViewElementClass<VM, any>, vm: VM | (() => VM)): Dispose;
/** Supply `instance` as the `T` that anything inside `host` asks for: an app's entry hands its root view the
 * boundaries it needs (the backend, its events, the options) this way, and the build checks each is one of the
 * app's boundaries. `T` is a named class or interface; the Vite plugin writes its token. Answers until disposed. */
export function provide<T>(host: Element, instance: T): Dispose;
export function provide(host: Element, second: unknown, third?: unknown): Dispose {
  if (arguments.length === 2) {
    throw new Error("provide<T>(host, instance) needs its type argument; was this file processed by the Earkeep Vite plugin?");
  }
  // A view class: the plugin's token for its view model. Otherwise the plugin wrote the type's token before the instance.
  const token = typeof second === "string" ? second : metaOf(second as ViewElementClass<object, any>)?.token;
  if (!token) throw new Error(`${(second as { name?: string }).name} was not processed by the Earkeep Vite plugin`);
  // An instance for a type is handed out as it is, even a function; a view model may be a function that makes it.
  const give: () => unknown =
    typeof second === "string" ? () => observeMock(third as object) : typeof third === "function" ? (third as () => unknown) : () => third;
  const answer = (e: Event) => {
    const event = e as InjectEvent;
    if (event.token !== token || event.handled) return;
    event.instance = give();
    event.handled = true;
    e.stopPropagation();
  };
  host.addEventListener(InjectEvent.type, answer);
  return () => host.removeEventListener(InjectEvent.type, answer);
}
