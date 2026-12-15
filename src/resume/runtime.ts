/**
 * The runtime of a resumable page: what the head bootstrap imports on the first event that reaches a sleeping host (SSR-28).
 * A build's runtime entry configures resuming (`configureResume`) and exports `wake`; nothing else of the framework loads
 * until then.
 *
 * `wake(event, path)` loads the module of each sleeping host on the event's path, waits until each has rendered (taken over
 * its drawing), and then dispatches the event again at its target, once, for the handlers that did not exist when it was
 * dispatched. Events wait their turn, so they replay in the order they happened.
 */
import { reportError } from "../errors.ts";
import { awake, registry, resumeConfig } from "./client.ts";

export { configureResume } from "./client.ts";

/** The longest a replay waits for a host's module and first render. */
const PATIENCE = 10_000;

const waking = new WeakMap<Element, Promise<void>>();

/** Loads the module of a sleeping host (once), and resolves when the host has rendered, or when it will not. */
function ready(host: Element): Promise<void> {
  let promise = waking.get(host);
  if (!promise) {
    promise = new Promise<void>((done) => {
      const timer = setTimeout(() => giveUp(), PATIENCE);
      const resolve = () => {
        clearTimeout(timer);
        done();
      };
      // What gives up leaves the registry, or the replay of the event would wake it again, for ever (the bootstrap hears it).
      const giveUp = () => {
        registry().delete(host);
        resolve();
      };
      awake.set(host, resolve);
      const load = resumeConfig()?.load;
      // A defined element renders, and so adopts its drawing, on its own; one nothing can load never will.
      if (customElements.get(host.localName)) return resolve();
      if (!load) return giveUp();
      Promise.resolve(load(host.localName)).catch((error) => {
        reportError(error, host);
        giveUp();
      });
    });
    waking.set(host, promise);
  }
  return promise;
}

async function replay(event: Event, path: EventTarget[]) {
  await Promise.all(path.filter((node): node is Element => node instanceof Element && registry().has(node)).map(ready));
  const target = path[0];
  if (!(target instanceof Node) || !target.isConnected) return;
  // An event of the same type and with the same properties, which is not the event itself: that one is over.
  const again = new (event.constructor as new (type: string, init: Event) => Event)(event.type, event);
  // The click's default action (a checkbox, a submit, a link) was done when the user clicked: the replay is for the handlers.
  const keep = (e: Event) => e.preventDefault();
  if (event.type === "click") window.addEventListener("click", keep, true);
  target.dispatchEvent(again);
  window.removeEventListener("click", keep, true);
}

let turn: Promise<void> = Promise.resolve();

/** Called by the bootstrap with an event that reached sleeping hosts, and the path it took (empty once it has been dispatched). */
export function wake(event: Event, path: EventTarget[]): Promise<void> {
  return (turn = turn.then(() => replay(event, path)).catch((error) => reportError(error, null)));
}
