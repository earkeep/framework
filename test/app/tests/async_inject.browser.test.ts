import { describe, it, expect, vi, beforeAll } from "vitest";
import { InjectEvent } from "@earkeep/framework/container";
import { metaOf } from "@earkeep/framework/element";
import { reactive } from "@earkeep/framework/reactivity";
import {
  AsyncHydrate,
  AsyncPlain,
  AsyncOwn,
  AsyncRoot,
  AsyncFrame,
  AsyncShadowFrame,
  AsyncLeaf,
  type Label,
} from "../src/asyncinject/views";
import { configureResume } from "../../../src/resume/client.ts";
import { defineTables, fnv1a } from "../../../src/resume/wire.ts";
import { script } from "./resume_pages.ts";
import { captureErrors, mount, settle } from "./helpers";

type Answer = Label | PromiseLike<Label>;

function defer() {
  let resolve!: (v: Label) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<Label>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

/** A stand-in for the overlays: answers each token with a value, or a promise of one, and counts the questions. */
function overlay(answers: Map<Function, () => Answer>) {
  const host = document.createElement("div");
  const asked: string[] = [];
  const released: string[] = [];
  const byToken = new Map([...answers].map(([ctor, make]) => [metaOf(ctor)!.token!, make]));
  host.addEventListener(InjectEvent.type, (e) => {
    const event = e as InjectEvent<Label>;
    const make = byToken.get(event.token);
    if (!make) return;
    asked.push(event.requester.localName);
    event.release = () => released.push(event.requester.localName);
    event.answer(make() as Answer);
    event.stopPropagation();
  });
  document.body.append(host);
  return { host, asked, released };
}

const q = (host: Element, selector: string) => host.querySelector(selector);
const html = (el: Element) => el.innerHTML.replace(/<!--.*?-->/g, "").trim();

describe("an answer that is a value", () => {
  it("renders at once, with no loading content and no pending task (DI-14)", async () => {
    const { host } = overlay(new Map([[AsyncOwn, () => ({ label: "now" })]]));
    const el = mount<AsyncOwn>("x-async-own", undefined, host);
    // Synchronously, in the connectedCallback: not even a microtask.
    expect(q(el, ".own")?.textContent).toBe("now");
    expect(q(el, ".own-loading")).toBeNull();
    await settle();
    expect(q(el, ".own")?.textContent).toBe("now");
  });
});

describe("a pending answer", () => {
  it("draws its own renderLoading, then the view (VW-10, DI-14)", async () => {
    const d = defer();
    const { host } = overlay(new Map([[AsyncOwn, () => d.promise]]));
    const el = mount("x-async-own", undefined, host);
    expect(q(el, ".own-loading")?.textContent).toBe("own loading");
    expect(q(el, ".own")).toBeNull();
    await settle();
    expect(q(el, ".own-loading")).not.toBeNull();
    d.resolve({ label: "loaded" });
    await settle();
    expect(q(el, ".own-loading")).toBeNull();
    expect(q(el, ".own")?.textContent).toBe("loaded");
  });

  it("uses the nearest ancestor's renderLoading, drawn in the waiting view's own place, handed the waiting view (VW-11)", async () => {
    const d = defer();
    const { host } = overlay(
      new Map<Function, () => Answer>([
        [AsyncRoot, () => ({ label: "root" })],
        [AsyncPlain, () => d.promise],
      ]),
    );
    const root = mount("x-async-root", undefined, host);
    await settle();
    const plain = q(root, "x-async-plain")!;
    expect(q(root, "h1")?.textContent).toBe("root");
    // The root's template is inside the waiting element, not in the root.
    expect(plain.querySelector(".root-loading")?.textContent).toBe("root loading for x-async-plain");
    expect(root.querySelectorAll(".root-loading")).toHaveLength(1);
    d.resolve({ label: "plain loaded" });
    await settle();
    expect(plain.querySelector(".root-loading")).toBeNull();
    expect(plain.querySelector(".plain")?.textContent).toBe("plain loaded");
  });

  it("draws nothing when no view on the way has renderLoading, then the view (VW-11)", async () => {
    const d = defer();
    const { host } = overlay(new Map([[AsyncPlain, () => d.promise]]));
    const el = mount("x-async-plain", undefined, host);
    await settle();
    expect(html(el)).toBe("");
    d.resolve({ label: "late" });
    await settle();
    expect(q(el, ".plain")?.textContent).toBe("late");
  });
});

describe("a rejected answer", () => {
  it("draws its own renderError (VW-10)", async () => {
    const d = defer();
    const { host } = overlay(new Map([[AsyncOwn, () => d.promise]]));
    const el = mount("x-async-own", undefined, host);
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => (e.preventDefault(), errors.push(e.error));
    window.addEventListener("error", onError);
    d.reject(new Error("chunk 404"));
    await settle();
    window.removeEventListener("error", onError);
    expect(q(el, ".own-error")?.textContent).toBe("own failed: Error: chunk 404");
    expect(q(el, ".own-loading")).toBeNull();
    expect(() => (el as unknown as AsyncOwn).label()).toThrow("chunk 404");
  });

  it("reports the failure as an error event as well (VW-10)", async () => {
    const d = defer();
    const { host } = overlay(new Map([[AsyncOwn, () => d.promise]]));
    mount("x-async-own", undefined, host);
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => (e.preventDefault(), errors.push(e.error));
    window.addEventListener("error", onError);
    d.reject(new Error("chunk 404"));
    await settle();
    window.removeEventListener("error", onError);
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("chunk 404");
  });

  it("uses the ancestor's renderError, in the waiting view's place (VW-11)", async () => {
    const d = defer();
    const { host } = overlay(
      new Map<Function, () => Answer>([
        [AsyncRoot, () => ({ label: "root" })],
        [AsyncPlain, () => d.promise],
      ]),
    );
    const root = mount("x-async-root", undefined, host);
    await settle();
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => (e.preventDefault(), errors.push(e.error));
    window.addEventListener("error", onError);
    d.reject(new Error("boom"));
    await settle();
    window.removeEventListener("error", onError);
    expect(q(root, "x-async-plain .root-error")?.textContent).toBe("root failed for x-async-plain: Error: boom");
    expect(errors).toHaveLength(1);
  });

  it("draws nothing when no view on the way has renderError", async () => {
    const d = defer();
    const { host } = overlay(new Map([[AsyncPlain, () => d.promise]]));
    const el = mount("x-async-plain", undefined, host);
    await settle();
    const onError = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener("error", onError);
    d.reject(new Error("boom"));
    await settle();
    window.removeEventListener("error", onError);
    expect(html(el)).toBe("");
  });
});

describe("disconnecting while pending", () => {
  it("drops the result when it resolves later: nothing happens, no error, and the model is released", async () => {
    const d = defer();
    const { host, asked, released } = overlay(new Map([[AsyncOwn, () => d.promise]]));
    const el = mount("x-async-own", undefined, host);
    expect(asked).toEqual(["x-async-own"]);
    el.remove();
    await settle();
    const errors = captureErrors(() => d.resolve({ label: "too late" }));
    await settle();
    expect(errors).toEqual([]);
    expect(html(el)).toBe("");
    expect(released).toEqual(["x-async-own"]);
  });

  it("drops a rejection that comes later too", async () => {
    const d = defer();
    const { host } = overlay(new Map([[AsyncOwn, () => d.promise]]));
    const el = mount("x-async-own", undefined, host);
    el.remove();
    await settle();
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => (e.preventDefault(), errors.push(e.error));
    window.addEventListener("error", onError);
    d.reject(new Error("late failure"));
    await settle();
    window.removeEventListener("error", onError);
    expect(errors).toEqual([]);
  });

  it("is not affected by a move within the page, and the old answer is dropped after a real reconnect", async () => {
    const first = defer();
    const second = defer();
    const answers = [first, second];
    const { host } = overlay(new Map([[AsyncOwn, () => answers.shift()!.promise]]));
    const el = mount("x-async-own", undefined, host);
    host.append(el); // a move: disconnect + connect in one task
    await settle();
    expect(answers).toHaveLength(1); // asked once
    el.remove();
    await settle();
    host.append(el); // a real reconnect: asks again
    first.resolve({ label: "first" });
    await settle();
    expect(q(el, ".own")).toBeNull(); // the first answer was dropped
    second.resolve({ label: "second" });
    await settle();
    expect(q(el, ".own")?.textContent).toBe("second");
  });
});

describe("children of a waiting view", () => {
  for (const [name, tag, Frame] of [
    ["light DOM", "x-async-frame", AsyncFrame],
    ["shadow DOM", "x-async-shadow-frame", AsyncShadowFrame],
  ] as const) {
    it(`set up only after it resolves (${name})`, async () => {
      const d = defer();
      const { host, asked } = overlay(
        new Map<Function, () => Answer>([
          [Frame, () => d.promise],
          [AsyncLeaf, () => ({ label: "leaf" })],
        ]),
      );
      const frame = document.createElement(tag);
      frame.append(document.createElement("x-async-leaf"));
      host.append(frame);
      await settle();
      expect(asked).toEqual([tag]); // the leaf has not asked
      expect(q(frame, ".leaf")).toBeNull();
      expect(frame.shadowRoot?.querySelector(".leaf") ?? null).toBeNull();
      d.resolve({ label: "frame" });
      await settle();
      expect(asked).toEqual([tag, "x-async-leaf"]);
      expect(q(frame, ".leaf")?.textContent).toBe("leaf");
    });
  }

  it("never set up when the view fails to load", async () => {
    const d = defer();
    const { host, asked } = overlay(
      new Map<Function, () => Answer>([
        [AsyncFrame, () => d.promise],
        [AsyncLeaf, () => ({ label: "leaf" })],
      ]),
    );
    const frame = document.createElement("x-async-frame");
    frame.append(document.createElement("x-async-leaf"));
    host.append(frame);
    await settle();
    const onError = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener("error", onError);
    d.reject(new Error("nope"));
    await settle();
    window.removeEventListener("error", onError);
    expect(asked).toEqual(["x-async-frame"]);
  });
});

// Real Chromium only: happy-dom parses innerHTML differently.
describe.skipIf("happyDOM" in window)("hydrating a view that waits", () => {
  // What the writer sends for its AsyncLate view (checked in test/ssr/render/async_inject.test.ts), under this view's tag: the
  // drawing without markers, and the host's script naming its three parts (the paragraph's text, the click, the number).
  const tables = defineTables({ v: 7, tags: ["x-async-hydrate"] });
  beforeAll(() => configureResume({ tables }));
  const SERVER = `<x-async-hydrate><p class="late">from the server</p><button>count 0</button>${script({
    v: 7,
    c: 0,
    s: fnv1a("p,button"),
    p: [
      { k: 0, a: [0], g: 0, f: 0 },
      { k: 3, a: [1], n: 0 },
      { k: 0, a: [1], g: 0, f: 6, l: 1 },
    ],
  })}</x-async-hydrate>`;
  const model = () =>
    reactive({
      label: "from the server",
      count: 0,
      inc() {
        this.count++;
      },
    });

  it("leaves the server's markup, the same nodes, until it resolves, then makes it live (VW-12)", async () => {
    const d = defer();
    const { host } = overlay(new Map([[AsyncHydrate, () => d.promise]]));
    const warn = vi.spyOn(console, "warn");
    host.innerHTML = SERVER;
    const el = host.firstElementChild!;
    const p = q(el, "p")!;
    const button = q(el, "button")!;
    await settle();
    expect(q(el, ".hydrate-loading")).toBeNull();
    expect(p.isConnected && button.isConnected).toBe(true);
    expect(html(el)).toBe('<p class="late">from the server</p><button>count 0</button>');
    // Not live yet: a click does nothing.
    (button as HTMLElement).click();
    await settle();
    expect(button.textContent).toBe("count 0");

    d.resolve(model() as never);
    await settle();
    expect(q(el, "p")).toBe(p);
    expect(q(el, "button")).toBe(button);
    expect(q(el, ".hydrate-loading")).toBeNull();
    (button as HTMLElement).click();
    await settle();
    expect(button.textContent).toBe("count 1");
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("Hydration mismatch"))).toEqual([]);
    warn.mockRestore();
  });

  it("replaces the markup with the error content when it rejects", async () => {
    const d = defer();
    const { host } = overlay(new Map([[AsyncHydrate, () => d.promise]]));
    const warn = vi.spyOn(console, "warn");
    host.innerHTML = SERVER;
    const el = host.firstElementChild!;
    const p = q(el, "p")!;
    await settle();
    expect(p.isConnected).toBe(true);
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => (e.preventDefault(), errors.push(e.error));
    window.addEventListener("error", onError);
    d.reject(new Error("chunk 404"));
    await settle();
    window.removeEventListener("error", onError);
    expect(p.isConnected).toBe(false);
    expect(q(el, ".hydrate-error")?.textContent).toBe("failed: Error: chunk 404");
    expect(q(el, "button")).toBeNull();
    expect(errors).toHaveLength(1);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("Hydration mismatch"))).toEqual([]);
    warn.mockRestore();
  });

  it("draws the loading content when there is no server markup (a client render)", async () => {
    const d = defer();
    const { host } = overlay(new Map([[AsyncHydrate, () => d.promise]]));
    const el = mount("x-async-hydrate", undefined, host);
    expect(q(el, ".hydrate-loading")).not.toBeNull();
  });
});

describe("on the server render", () => {
  it("announces a waiting view as a pending task that completes when it has settled", async () => {
    document.documentElement.setAttribute("data-earkeep-render", "server");
    const d = defer();
    const { host } = overlay(new Map([[AsyncOwn, () => d.promise]]));
    const tasks: Promise<void>[] = [];
    host.addEventListener("pending-task", (e) => tasks.push((e as unknown as { complete: Promise<void> }).complete));
    mount("x-async-own", undefined, host);
    expect(tasks).toHaveLength(1);
    let done = false;
    void tasks[0].then(() => (done = true));
    await settle();
    expect(done).toBe(false);
    d.resolve({ label: "late" });
    await tasks[0];
    expect(done).toBe(true);
  });
});
