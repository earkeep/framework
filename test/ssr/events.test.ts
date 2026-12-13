/** Events in the server DOM: listeners, phases, propagation, shadow roots. */
import { describe, it, expect, vi } from "vitest";
import { EventTargetImpl, reporting } from "../../src/ssr/dom/events.ts";
import { CustomElementRegistry, Document, connectTree } from "../../src/ssr/dom/nodes.ts";
import { parseDocument } from "../../src/ssr/dom/html.ts";

function tree() {
  const doc = new Document(new CustomElementRegistry());
  parseDocument("<div><p><b></b></p></div>", doc);
  connectTree(doc);
  const window = new EventTargetImpl();
  doc.defaultView = window;
  const div = doc.body!.firstElementChild!;
  const p = div.firstElementChild!;
  const b = p.firstElementChild!;
  return { doc, window, div, p, b };
}

describe("listeners", () => {
  it("hear events in capture, at target and bubble order, up to the window", () => {
    const { window, doc, div, b } = tree();
    const order: string[] = [];
    const on = (name: string, target: EventTargetImpl, capture = false) =>
      target.addEventListener(
        "x",
        (e) => order.push(`${name}${capture ? " capture" : ""} ${(e as Event).eventPhase} ${e.currentTarget === target}`),
        capture,
      );
    on("window", window, true);
    on("div", div, true);
    on("b", b, true);
    on("b", b);
    on("div", div);
    on("doc", doc);
    on("window", window);
    const event = new Event("x", { bubbles: true });
    expect(b.dispatchEvent(event)).toBe(true);
    expect(order).toEqual([
      "window capture 1 true",
      "div capture 1 true",
      "b capture 2 true",
      "b 2 true",
      "div 3 true",
      "doc 3 true",
      "window 3 true",
    ]);
    expect([event.target, event.currentTarget, event.eventPhase, event.composedPath()]).toEqual([b, null, 0, []]);
  });

  it("do not bubble an event that does not", () => {
    const { div, b } = tree();
    const heard = vi.fn();
    div.addEventListener("x", heard);
    b.dispatchEvent(new Event("x"));
    expect(heard).not.toHaveBeenCalled();
  });

  it("are added once, removed, run once, cut by a signal, and may be objects", () => {
    const { b } = tree();
    const heard: string[] = [];
    const fn = () => heard.push("fn");
    b.addEventListener("x", fn);
    b.addEventListener("x", fn);
    b.addEventListener("x", null);
    b.addEventListener("x", () => heard.push("once"), { once: true });
    b.addEventListener("x", { handleEvent: () => heard.push("object") });
    const controller = new AbortController();
    b.addEventListener("x", () => heard.push("signal"), { signal: controller.signal });
    b.addEventListener("x", () => heard.push("aborted"), { signal: AbortSignal.abort() });
    b.dispatchEvent(new Event("x"));
    controller.abort();
    b.removeEventListener("x", fn);
    b.removeEventListener("x", fn);
    b.removeEventListener("y", fn);
    b.addEventListener("x", fn, true);
    b.removeEventListener("x", fn, true);
    b.dispatchEvent(new Event("x"));
    expect(heard).toEqual(["fn", "once", "object", "signal", "object"]);
  });

  it("skip a listener another removed during the dispatch", () => {
    const { b } = tree();
    const heard: string[] = [];
    const second = () => heard.push("second");
    b.addEventListener("x", () => (heard.push("first"), b.removeEventListener("x", second)));
    b.addEventListener("x", second);
    b.dispatchEvent(new Event("x"));
    expect(heard).toEqual(["first"]);
  });

  it("stop an event, at once or after the current target", () => {
    const { div, p, b } = tree();
    const heard: string[] = [];
    b.addEventListener("x", (e) => (heard.push("b1"), e.stopPropagation()));
    b.addEventListener("x", () => heard.push("b2"));
    p.addEventListener("x", () => heard.push("p"));
    b.dispatchEvent(new Event("x", { bubbles: true }));
    expect(heard).toEqual(["b1", "b2"]);
    heard.length = 0;
    div.addEventListener("y", (e) => (heard.push("div"), e.stopImmediatePropagation()), true);
    div.addEventListener("y", () => heard.push("div again"), true);
    b.addEventListener("y", () => heard.push("b"));
    b.dispatchEvent(new Event("y", { bubbles: true }));
    expect(heard).toEqual(["div"]);
  });

  it("tell whether the default was prevented", () => {
    const { b } = tree();
    b.addEventListener("x", (e) => e.preventDefault());
    expect(b.dispatchEvent(new Event("x", { cancelable: true }))).toBe(false);
  });

  it("report what a listener throws, and go on", () => {
    const { b } = tree();
    const report = reporting.report;
    const seen: unknown[] = [];
    reporting.report = (e, target) => void seen.push([(e as Error).message, target]);
    try {
      b.addEventListener("x", () => {
        throw new Error("listener");
      });
      const after = vi.fn();
      b.addEventListener("x", after);
      b.dispatchEvent(new Event("x"));
      expect(seen).toEqual([["listener", b]]);
      expect(after).toHaveBeenCalled();
    } finally {
      reporting.report = report;
    }
  });

  it("report to the console before a window takes over", async () => {
    vi.resetModules();
    const fresh = await import("../../src/ssr/dom/events.ts");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fresh.reporting.report(new Error("logged"), new fresh.EventTargetImpl());
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("shadow roots", () => {
  it("keep an event inside unless it is composed, and show it as coming from the host outside", () => {
    const { doc, div } = tree();
    const host = doc.createElement("x-host");
    div.append(host);
    const root = host.attachShadow({ mode: "open" });
    const inner = doc.createElement("i");
    root.append(inner);
    const seen: string[] = [];
    root.addEventListener("x", (e) => seen.push(`root ${(e.target as Element).localName}`));
    div.addEventListener("x", (e) => seen.push(`div ${(e.target as Element).localName}`));
    inner.dispatchEvent(new Event("x", { bubbles: true }));
    expect(seen).toEqual(["root i"]);
    seen.length = 0;
    const composed = new Event("x", { bubbles: true, composed: true });
    div.addEventListener("x", (e) => seen.push(`path ${e.composedPath().length}`));
    inner.dispatchEvent(composed);
    expect(seen).toEqual(["root i", "div x-host", "path 8"]);
    // Through two shadow trees: retargeted to the outer host.
    const nested = doc.createElement("x-nested");
    root.append(nested);
    const deep = nested.attachShadow({ mode: "open" });
    const deepest = doc.createElement("u");
    deep.append(deepest);
    seen.length = 0;
    deepest.dispatchEvent(new Event("y", { bubbles: true, composed: true }));
    div.addEventListener("y", (e) => seen.push((e.target as Element).localName));
    root.addEventListener("y", (e) => seen.push((e.target as Element).localName));
    deepest.dispatchEvent(new Event("y", { bubbles: true, composed: true }));
    expect(seen).toEqual(["x-nested", "x-host"]);
  });
});

type Element = import("../../src/ssr/dom/nodes.ts").Element;
