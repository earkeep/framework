/**
 * What `wake` does with an event the bootstrap handed over (SSR-28): loads the module of each sleeping host on its path,
 * waits for the host to render, and dispatches the event again, once, in the order the events happened.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { UIElement } from "../../../src/element.ts";
import { html } from "../../../src/template.ts";
import {
  awake,
  configureResume,
  listens,
  recordOf,
  registry,
  resumeAwake,
  resumeContainer,
  resumeFailed,
  resumeLeaving,
} from "../../../src/resume/client.ts";
import { REPLAY } from "../../../src/resume/client.ts";
import { wake, wakeSleepers } from "../../../src/resume/runtime.ts";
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

describe("which hosts an event wakes (SSR-30)", () => {
  const record = (t?: number[]) => ({ v: 7, c: 0, s: 0, p: [], ...(t ? { t } : {}) });
  it("wakes any host for one of the ten and a stale host for any event, and for one of the build's own only a host that binds it", () => {
    configureResume({ tables: { v: 7, tags: [], events: ["dblclick", "pick"] } });
    expect(listens(record(), "click")).toBe(true);
    expect(listens(0, "pick")).toBe(true);
    expect(listens(record([11]), "pick")).toBe(true);
    expect(listens(record([10]), "pick")).toBe(false);
    expect(listens(record(), "dblclick")).toBe(false);
    // A type the build did not list is not one it holds back.
    expect(listens(record(), "mouseup")).toBe(true);
  });

  it("replays through, and waits for, the sleeping hosts that bind the event only", async () => {
    configureResume({ tables: { v: 7, tags: [], events: ["dblclick"] }, load: async () => {} });
    const box = document.createElement("div");
    box.innerHTML = "<i><b>x</b></i>";
    document.body.append(box);
    const [outer, inner] = [box.firstElementChild!, box.querySelector("b")!];
    registry().set(outer, record([10]) as never);
    registry().set(inner, record() as never);
    const seen: string[] = [];
    inner.addEventListener("dblclick", () => seen.push("replayed"));
    const done = new Promise<void>((resolve) => awake.set(outer, resolve));
    const turn = wake(new MouseEvent("dblclick", { bubbles: true, composed: true }), [inner, outer]);
    // The outer host binds it and wakes (it leaves the registry as its first render ends); the inner one does not, and is asleep still.
    resumeAwake(outer);
    await Promise.all([turn, done]);
    expect(seen).toEqual(["replayed"]);
    expect(registry().has(inner)).toBe(true);
  });

  it("takes the flags the bootstrap set off a node when its host is awake or given up on", () => {
    configureResume({ tables: { v: 7, tags: [], events: ["dblclick"] } });
    const box = document.createElement("div");
    box.innerHTML = "<p></p><s></s>";
    const [a, b] = [box.children[0] as HTMLElement, box.children[1] as HTMLElement];
    const flagged = (host: Element, node: HTMLElement, n: number, type: string) => {
      (node as unknown as Record<string, number>)["~" + type] = 5;
      registry().set(host, {
        v: 7,
        c: 0,
        s: 0,
        p: [
          { k: 3, a: [], n, e: 5, x: node },
          { k: 0, a: [], x: node },
        ],
      } as never);
    };
    flagged(a, a, 0, "click");
    flagged(b, b, 10, "dblclick");
    resumeAwake(a);
    expect("~click" in a).toBe(false);
    resumeFailed(b);
    expect("~dblclick" in b).toBe(false);
  });
});

describe("a replayed event (SSR-28)", () => {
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

  const closedClass = () =>
    class extends UIElement {
      static shadow: ShadowRootInit = { mode: "closed" };
      render() {
        return html`<i>drawn</i>`;
      }
    };

  it("does not replay an event at a closed host, stale or not: where it was inside the root cannot be told (SSR-26)", async () => {
    const tag = `ek-replay-${n++}`;
    let host!: Element;
    // The module of the host defines its element, which adopts (here: gives up on) the server's drawing.
    configureResume({
      tables,
      load: async () => {
        customElements.define(tag, closedClass());
        resumeAwake(host);
      },
    });
    host = sleeping(tag).host;
    const seen: string[] = [];
    host.addEventListener("click", () => seen.push("replayed"));
    // The host is stale (record 0): the record has no `o`, the element's class says it is closed.
    await wake(click(), [host]);
    expect(seen).toEqual([]);
  });

  it("replays at an awake closed element when the host that woke is another one", async () => {
    const tag = `ek-replay-${n++}`;
    customElements.define(tag, closedClass());
    let outer!: Element;
    configureResume({ tables, load: async () => resumeAwake(outer) });
    outer = sleeping(`ek-replay-${n++}`).host;
    const leaf = document.createElement(tag);
    outer.append(leaf);
    const seen: string[] = [];
    leaf.addEventListener("click", () => seen.push("leaf"));
    await wake(click(), [leaf, outer]);
    expect(seen).toEqual(["leaf"]);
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

  it("waits for a defined element to take over its drawing, then gives up on it and goes ahead", async () => {
    vi.useFakeTimers();
    const tag = `ek-replay-${n++}`;
    // An element that has not drawn (it is defined, and the host still sleeps in the registry).
    customElements.define(tag, class extends HTMLElement {});
    const load = vi.fn();
    configureResume({ tables, load, patience: 500 });
    const { host, button } = sleeping(tag);
    let heard = 0;
    button.addEventListener("click", () => heard++);
    const done = wake(click(), [button, host]);
    await vi.advanceTimersByTimeAsync(499);
    expect(heard).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(heard).toBe(1);
    expect(load).not.toHaveBeenCalled();
    // It is not asleep any more: the next event goes at once, and the host draws again if its element renders after all.
    expect(registry().has(host)).toBe(false);
    await wake(click(), [button, host]);
    expect(heard).toBe(2);
    expect(recordOf(host)).toBe(0);
  });

  it("does not leave a host that failed in its setup waiting", async () => {
    const { host, button } = sleeping(`ek-replay-${n++}`);
    const waiting = new Promise<void>((done) => awake.set(host, done));
    resumeFailed(host);
    await waiting;
    expect(registry().has(host)).toBe(false);
    // It still counts as drawn by the server: a host around it must not claim its slots' content again (SL-11).
    expect(recordOf(host)).toBe(0);
    resumeFailed(button);
    expect(recordOf(button)).toBeUndefined();
  });

  it("replays a click on a checkbox as the visitor left it, and the handler sees that", async () => {
    configureResume({ tables });
    const { host } = sleeping(`ek-replay-${n++}`);
    const input = document.createElement("input");
    input.type = "checkbox";
    host.append(input);
    // The visitor's click made it checked.
    input.checked = true;
    const seen: boolean[] = [];
    input.addEventListener("click", () => seen.push(input.checked));
    await wake(click(), [input, host]);
    expect(seen).toEqual([true]);
    expect(input.checked).toBe(true);
  });

  it("shows a checkbox the toggled value for a click that was prevented, as the page did, and leaves it as it is", async () => {
    configureResume({ tables });
    const { host } = sleeping(`ek-replay-${n++}`);
    const input = document.createElement("input");
    input.type = "checkbox";
    host.append(input);
    const seen: boolean[] = [];
    input.addEventListener("click", () => seen.push(input.checked));
    const prevented = click();
    prevented.preventDefault();
    await wake(prevented, [input, host]);
    // A prevented click toggles the control for its listeners and puts it back: so it did for the visitor.
    expect(seen).toEqual([true]);
    expect(input.checked).toBe(false);
  });

  it("asks for a host once when a replay and the wake attribute both do: one wait serves both", async () => {
    vi.useFakeTimers();
    let loaded = 0;
    let host!: Element;
    configureResume({
      tables,
      load: async () => {
        loaded++;
      },
    });
    const made = sleeping(`ek-replay-${n++}`);
    host = made.host;
    host.setAttribute("wake", "load");
    wakeSleepers();
    const done = wake(click(), [made.button, host]);
    await vi.advanceTimersByTimeAsync(0);
    // The element has rendered: every one that waited goes on, well before the patience is out.
    resumeAwake(host);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(loaded).toBe(1);
  });

  it("wakes a host drawn again before the hosts inside it, and drops the one that left the page with it, without waiting", async () => {
    vi.useFakeTimers();
    const loaded: string[] = [];
    const outerTag = `ek-replay-${n++}`;
    const innerTag = `ek-replay-${n++}`;
    const box = document.createElement("div");
    box.innerHTML = `<${outerTag}><${innerTag}><button>Go</button></${innerTag}></${outerTag}>`;
    document.body.append(box);
    const [outer, inner] = [box.firstElementChild!, box.querySelector(innerTag)!];
    // The outer host is sent as it was given (`u`), the inner one is stale: both are drawn again.
    registry().set(outer, { v: 7, c: 0, s: 0, u: 1, p: [] });
    registry().set(inner, 0);
    configureResume({
      tables,
      load: async (tag) => {
        loaded.push(tag);
        // The outer host's drawing takes the inner host with it.
        inner.remove();
        resumeAwake(outer);
      },
    });
    const seen: string[] = [];
    window.addEventListener("click", () => seen.push("click"), { once: true });
    const button = inner.querySelector("button")!;
    const done = wake(click(), [button, inner, outer]);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(loaded).toEqual([outerTag]);
    // Settled at once, not after the patience (10 s).
    expect(seen).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("lets go of the hosts in what is cleared, the ones in a shadow root too", () => {
    configureResume({ tables });
    const outer = document.createElement("div");
    const card = document.createElement("div");
    const shadowed = card.attachShadow({ mode: "open" }).appendChild(document.createElement("div"));
    outer.append(card);
    document.body.append(outer);
    const released = vi.fn();
    registry().set(shadowed, 0);
    awake.set(shadowed, released);
    resumeLeaving([outer]);
    expect(released).toHaveBeenCalledTimes(1);
    expect(registry().has(shadowed)).toBe(false);
    expect(recordOf(shadowed)).toBe(0);
  });

  it("lets go of the hosts in a host it clears as stale", () => {
    configureResume({ tables });
    const { host } = sleeping(`ek-replay-${n++}`);
    const inner = document.createElement("div");
    host.append(inner);
    const released = vi.fn();
    registry().set(inner, 0);
    awake.set(inner, released);
    resumeContainer(host);
    expect(released).toHaveBeenCalledTimes(1);
    expect(host.childNodes).toHaveLength(0);
  });

  it("replays a click on a radio as the visitor left the group", async () => {
    configureResume({ tables });
    const { host } = sleeping(`ek-replay-${n++}`);
    const form = document.createElement("form");
    const radios = ["a", "b"].map((value) => Object.assign(document.createElement("input"), { type: "radio", name: "g", value }));
    const other = Object.assign(document.createElement("input"), { type: "radio", name: "other", checked: true });
    form.append(...radios, other);
    host.append(form);
    radios[1].checked = true;
    const seen: boolean[] = [];
    radios[1].addEventListener("click", () => seen.push(radios[1].checked));
    await wake(click(), [radios[1], form, host]);
    expect(seen).toEqual([true]);
    expect(radios.map((r) => r.checked)).toEqual([false, true]);
    expect(other.checked).toBe(true);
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

  it("waits for the dispatch it was asked for in to be over, and joins a second call for the same event (SSR-26)", async () => {
    const tag = `ek-replay-${n++}`;
    let host!: Element;
    const load = vi.fn(async () => resumeAwake(host));
    configureResume({ tables, load });
    const made = sleeping(tag);
    host = made.host;
    const button = made.button;
    const seen: string[] = [];
    const event = click();
    let first!: Promise<void>;
    let second!: Promise<void>;
    // The bootstrap's listener at capture asks for a wake, and its listener on the way up asks again for the same event: the visitor's own event runs
    // the microtasks between them.
    document.addEventListener(
      "click",
      () => {
        first = wake(event, [button, host], [], true);
        seen.push("asked");
      },
      { once: true },
    );
    window.addEventListener(
      "click",
      () => {
        second = wake(event, [button, host], [host], false);
        seen.push("asked again");
      },
      { once: true },
    );
    button.dispatchEvent(event);
    await Promise.resolve();
    await first;
    await second;
    expect(seen).toEqual(["asked", "asked again"]);
    // One wake, for the one event.
    expect(load).toHaveBeenCalledTimes(1);
    document.body.replaceChildren();
  });

  it("does not ask for an event again that is being called for already, once its dispatch is over (SSR-26)", async () => {
    let host!: Element;
    const load = vi.fn(() => new Promise<void>((resolve) => setTimeout(() => (resumeAwake(host), resolve()), 50)));
    configureResume({ tables, load });
    const made = sleeping(`ek-replay-${n++}`);
    host = made.host;
    const event = click();
    const first = wake(event, [made.button, host]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await wake(event, [made.button, host], [host], false);
    await first;
    expect(load).toHaveBeenCalledTimes(1);
    document.body.replaceChildren();
  });

  it("runs the global listener of a host at once for an event being called for already, though a later event holds the host (SSR-26)", async () => {
    const tag = `ek-replay-${n++}`;
    customElements.define(
      tag,
      class extends UIElement {
        render() {
          return html`<i @document:click=${() => heard.push("global")}>x</i>`;
        }
      },
    );
    const heard: string[] = [];
    const awakeHost = document.createElement(tag);
    document.body.append(awakeHost);
    await settle();
    let slow!: Element;
    configureResume({ tables, load: () => new Promise<void>((resolve) => setTimeout(() => (resumeAwake(slow), resolve()), 60)) });
    const made = sleeping(`ek-replay-${n++}`);
    slow = made.host;
    const first = click();
    const slowTurn = wake(first, [made.button, slow]);
    // A later event is waiting for the awake host: its listeners are held behind it.
    const later = wake(click(), [document], [awakeHost], false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    // The first event is dispatched again, while it is being called for: it is not waited for again, and the listener runs.
    document.dispatchEvent(first);
    expect(heard).toEqual(["global"]);
    await Promise.all([slowTurn, later]);
    document.body.replaceChildren();
  });

  it("is not called for before the event's dispatch is over, even where the DOM does not report a phase of its own (SSR-26)", async () => {
    configureResume({ tables });
    const { host, button } = sleeping(`ek-replay-${n++}`);
    let heard = 0;
    button.addEventListener("click", () => heard++);
    let phases = [2, 3];
    const phase = vi.spyOn(Event.prototype, "eventPhase", "get").mockImplementation(() => phases.shift() ?? 0);
    try {
      await wake(Object.assign(click(), { k: 1, r: 3 }), [button, host]);
    } finally {
      phase.mockRestore();
    }
    expect(phases).toEqual([]);
    expect(heard).toBeGreaterThan(0);
  });

  it("calls a woken host with no listener of the document or the window for the event, and the others (SSR-26)", async () => {
    let host!: Element;
    configureResume({ tables, load: async () => resumeAwake(host) });
    const made = sleeping(`ek-replay-${n++}`);
    host = made.host;
    await wake(click(), [made.button, document, window], [host], false);
    expect(registry().has(host)).toBe(false);
  });

  it("keeps the dispatch again from going past the .stop of a listener that heard the original, and not past a .stop.self that was for another target (SSR-26)", async () => {
    configureResume({ tables });
    const tag = `ek-replay-${n++}`;
    customElements.define(
      tag,
      class extends UIElement {
        render() {
          return html`<div @click.stop=${() => {}}><b></b></div><i @click.stop.self=${() => {}}><u></u></i>`;
        }
      },
    );
    const host = document.createElement(tag);
    document.body.append(host);
    await settle();
    let reached = 0;
    window.addEventListener("click", () => reached++);
    // A dispatch again for an original that these listeners heard: the original reached them, then was stopped there.
    const again = (target: Element) => {
      const original = click();
      target.dispatchEvent(original);
      reached = 0;
      const event = click();
      (event as unknown as Record<symbol, Event>)[REPLAY] = original;
      target.dispatchEvent(event);
    };
    again(host.querySelector("b")!);
    expect(reached).toBe(0);
    // The .stop.self of the <i> is not for a click on what is inside it: it goes on; at the <i> itself it stops.
    again(host.querySelector("u")!);
    expect(reached).toBe(1);
    again(host.querySelector("i")!);
    expect(reached).toBe(0);
    document.body.replaceChildren();
  });
});
