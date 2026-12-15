/**
 * What `wake` does with an event the bootstrap handed over (SSR-28): loads the module of each sleeping host on its path,
 * waits for the host to render, and dispatches the event again, once, in the order the events happened.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { UIElement } from "../../../src/element.ts";
import { html } from "../../../src/template.ts";
import { configureResume, registry, resumeAwake } from "../../../src/resume/client.ts";
import { wake } from "../../../src/resume/runtime.ts";
import { tables } from "./resume_pages.ts";
import { settle } from "./helpers.ts";

let n = 0;
/** A host the bootstrap marked stale, with a button inside it. */
function sleeping(tag: string) {
  // Parsed, as a page's markup is: an element made with createElement before its definition is not upgraded by every DOM.
  const box = document.createElement("div");
  box.innerHTML = `<${tag}><button>Go</button></${tag}>`;
  const host = box.firstElementChild!;
  registry().set(host, 0);
  document.body.append(box);
  return { host, button: host.querySelector("button")! };
}
const click = () => new MouseEvent("click", { bubbles: true, composed: true, cancelable: true });
const define = (tag: string) => {
  customElements.define(
    tag,
    class extends UIElement {
      render() {
        return html`<i>drawn</i>`;
      }
    },
  );
  // A page's elements connect after their module loads; these were connected before, and not every DOM upgrades them on define.
  customElements.upgrade(document.body);
};

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  window.addEventListener("error", swallow);
});
const swallow = (e: Event) => e.preventDefault();
afterEach(() => {
  error.mockRestore();
  window.removeEventListener("error", swallow);
  configureResume({ tables });
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("a replayed event", () => {
  it("loads the module of the sleeping host once, waits for its first render, and dispatches the event once", async () => {
    const tag = `ek-replay-${n++}`;
    // What the module's element does on connecting (the Chrome tests run the real one): draw again, and take the host out.
    let host!: Element;
    const load = vi.fn(async (_tag: string) => {
      host.innerHTML = "<i>drawn</i>";
      resumeAwake(host);
    });
    configureResume({ tables, load });
    host = sleeping(tag).host;
    const seen: string[] = [];
    host.addEventListener("click", () => seen.push(host.innerHTML.replace(/<!--[[\]]-->/g, "")));
    await Promise.all([wake(click(), [host]), wake(click(), [host])]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(tag);
    // Both events replayed, after the host drew itself (it had been cleared and drawn again).
    expect(seen).toEqual(["<i>drawn</i>", "<i>drawn</i>"]);
    expect(registry().has(host)).toBe(false);
  });

  it("does not load an element that is defined: it renders on its own", async () => {
    const tag = `ek-replay-${n++}`;
    define(tag);
    const load = vi.fn();
    configureResume({ tables, load });
    const { host, button } = sleeping(tag);
    await settle();
    await wake(click(), [button, host]);
    expect(load).not.toHaveBeenCalled();
  });

  it("asks a defined element nothing, again and again, while it has not rendered yet", async () => {
    const tag = `ek-replay-${n++}`;
    // An element that has not drawn (it is defined, and the host still sleeps in the registry).
    customElements.define(tag, class extends HTMLElement {});
    const load = vi.fn();
    configureResume({ tables, load });
    const { host, button } = sleeping(tag);
    let heard = 0;
    button.addEventListener("click", () => heard++);
    await wake(click(), [button, host]);
    await wake(click(), [button, host]);
    expect(heard).toBe(2);
    expect(load).not.toHaveBeenCalled();
    expect(registry().has(host)).toBe(true);
  });

  it("goes ahead when nothing can load the module", async () => {
    configureResume({ tables });
    const { host, button } = sleeping(`ek-replay-${n++}`);
    let heard = 0;
    button.addEventListener("click", () => heard++);
    await wake(click(), [button, host]);
    expect(heard).toBe(1);
  });

  it("goes ahead, and says so, when the module fails to load", async () => {
    const reported: string[] = [];
    window.addEventListener("error", (e) => reported.push(e.message), { once: true });
    configureResume({
      tables,
      load: async () => {
        throw new Error("no module");
      },
    });
    const { host, button } = sleeping(`ek-replay-${n++}`);
    let heard = 0;
    button.addEventListener("click", () => heard++);
    await wake(click(), [button, host]);
    expect(heard).toBe(1);
    expect(reported).toEqual(["no module"]);
    expect(registry().has(host)).toBe(false);
  });

  it("goes ahead when a host never renders, after it has waited long enough", async () => {
    vi.useFakeTimers();
    configureResume({ tables, load: async () => {} });
    const { host, button } = sleeping(`ek-replay-${n++}`);
    let heard = 0;
    button.addEventListener("click", () => heard++);
    const done = wake(click(), [button, host]);
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(heard).toBe(1);
    // A host that gave up is not woken by the replay the bootstrap hears (that would be for ever).
    expect(registry().has(host)).toBe(false);
  });

  it("is dropped when its target left the page while the module loaded", async () => {
    const { host, button } = sleeping(`ek-replay-${n++}`);
    configureResume({
      tables,
      load: async () => {
        host.replaceChildren();
        resumeAwake(host);
      },
    });
    let heard = 0;
    button.addEventListener("click", () => heard++);
    // The host draws itself again, and the button the event was for is not in the page any more.
    await wake(click(), [button, host]);
    expect(button.isConnected).toBe(false);
    expect(heard).toBe(0);
  });

  it("is dropped when its target is not a node", async () => {
    await wake(click(), [window]);
    await wake(click(), []);
  });

  it("is a click whose default action is not done again: it reached the page when the user clicked", async () => {
    configureResume({ tables });
    const { host, button } = sleeping(`ek-replay-${n++}`);
    const seen: boolean[] = [];
    button.addEventListener("click", (e) => seen.push(e.defaultPrevented));
    await wake(click(), [button, host]);
    // Other events are not given a default action either way.
    const keys: boolean[] = [];
    button.addEventListener("keydown", (e) => keys.push(e.defaultPrevented));
    await wake(new KeyboardEvent("keydown", { bubbles: true }), [button, host]);
    expect(seen).toEqual([true]);
    expect(keys).toEqual([false]);
    // And nothing it prevented lingers for the next click.
    const next = new MouseEvent("click", { bubbles: true, cancelable: true });
    button.dispatchEvent(next);
    expect(next.defaultPrevented).toBe(false);
  });

  it("moves on after an event that fails", async () => {
    configureResume({ tables });
    const { host, button } = sleeping(`ek-replay-${n++}`);
    const bad = click();
    Object.defineProperty(bad, "constructor", { value: undefined });
    let heard = 0;
    button.addEventListener("click", () => heard++);
    await wake(bad, [button, host]);
    await wake(click(), [button, host]);
    expect(heard).toBe(1);
  });
});
