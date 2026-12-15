/** Hosts that wake without an event (SSR-34): `wake="load"`, `idle` and `visible`; any other value waits for an interaction. */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { configureResume, recordOf, registry, resumeAwake } from "../../../src/resume/client.ts";
import { wakeSleepers } from "../../../src/resume/runtime.ts";
import { tables } from "./resume_pages.ts";

/** A sleeping host the way the bootstrap left it. */
function sleeper(mode: string | null, tag = "ek-mode") {
  const host = document.createElement(tag);
  if (mode !== null) host.setAttribute("wake", mode);
  registry().set(host, 0);
  document.body.append(host);
  return host;
}

let loaded: string[];
beforeEach(() => {
  loaded = [];
  configureResume({ tables, load: async (tag) => void loaded.push(tag) });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "readyState");
  configureResume({ tables });
});

describe("wake modes (SSR-34)", () => {
  it("load wakes the host at once, once, whatever calls for it again", async () => {
    sleeper("load", "ek-a");
    wakeSleepers();
    wakeSleepers();
    await Promise.resolve();
    expect(loaded).toEqual(["ek-a"]);
  });

  it("finds a host inside a shadow root", async () => {
    const outer = document.createElement("ek-outer");
    document.body.append(outer);
    const host = document.createElement("ek-inner");
    host.setAttribute("wake", "load");
    outer.attachShadow({ mode: "open" }).append(host);
    registry().set(host, 0);
    wakeSleepers();
    await Promise.resolve();
    expect(loaded).toEqual(["ek-inner"]);
  });

  it("interaction, no attribute and an unknown value leave the host asleep, and a host that is not asleep is left alone", async () => {
    sleeper("interaction", "ek-b");
    sleeper("sometime", "ek-c");
    sleeper(null, "ek-d");
    const awake = document.createElement("ek-e");
    awake.setAttribute("wake", "load");
    document.body.append(awake);
    wakeSleepers();
    await Promise.resolve();
    expect(loaded).toEqual([]);
  });

  it("idle waits for the browser to be idle, or for a moment when it cannot say", async () => {
    vi.useFakeTimers();
    const ask = vi.fn((run: () => void) => void setTimeout(run, 50));
    vi.stubGlobal("requestIdleCallback", ask);
    sleeper("idle", "ek-f");
    wakeSleepers();
    expect(loaded).toEqual([]);
    await vi.advanceTimersByTimeAsync(50);
    expect(ask).toHaveBeenCalledOnce();
    expect(loaded).toEqual(["ek-f"]);
    vi.stubGlobal("requestIdleCallback", undefined);
    sleeper("idle", "ek-g");
    wakeSleepers();
    await vi.advanceTimersByTimeAsync(199);
    expect(loaded).toEqual(["ek-f"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(loaded).toEqual(["ek-f", "ek-g"]);
  });

  it("visible wakes a host when it first shows, and then no longer watches it", async () => {
    const seen: { observed: Element[]; unobserved: Element[]; report?: (entries: unknown[]) => void } = { observed: [], unobserved: [] };
    class Observer {
      constructor(report: (entries: unknown[]) => void) {
        seen.report = report;
      }
      observe = (el: Element) => void seen.observed.push(el);
      unobserve = (el: Element) => void seen.unobserved.push(el);
    }
    vi.stubGlobal("IntersectionObserver", Observer);
    const one = sleeper("visible", "ek-h");
    const two = sleeper("visible", "ek-i");
    wakeSleepers();
    expect(seen.observed).toEqual([one, two]);
    expect(loaded).toEqual([]);
    seen.report!([
      { target: one, isIntersecting: false },
      { target: two, isIntersecting: true },
    ]);
    await Promise.resolve();
    expect(seen.unobserved).toEqual([two]);
    expect(loaded).toEqual(["ek-i"]);
  });

  it("does not wait for, or give up on, an idle host that woke by itself in the meantime", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    const host = sleeper("idle", "ek-k");
    wakeSleepers();
    // Its module came with another host's: it has adopted its drawing and left the registry.
    resumeAwake(host);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(recordOf(host)).toBeUndefined();
  });

  it.skipIf(!navigator.userAgent.includes("HappyDOM"))(
    "starts when the document has been parsed, if the runtime loads sooner",
    async () => {
      Object.defineProperty(document, "readyState", { configurable: true, get: () => "loading" });
      vi.resetModules();
      const client = await import("../../../src/resume/client.ts");
      const fresh: string[] = [];
      client.configureResume({ tables, load: async (tag) => void fresh.push(tag) });
      const host = document.createElement("ek-j");
      host.setAttribute("wake", "load");
      client.registry().set(host, 0);
      document.body.append(host);
      await import("../../../src/resume/runtime.ts");
      expect(fresh).toEqual([]);
      document.dispatchEvent(new Event("DOMContentLoaded"));
      await Promise.resolve();
      expect(fresh).toEqual(["ek-j"]);
    },
  );
});
