import { describe, it, expect, vi, beforeEach } from "vitest";
import { InjectEvent } from "@earkeep/framework/container";
import { metaOf } from "@earkeep/framework/element";
import { reactive } from "@earkeep/framework/reactivity";
import { watch, effect, every, after, flush } from "@earkeep/framework";
import { refreshLive } from "../../../src/element.ts";
import { LifetimeView, LifetimeThrows, lifetimeLog, signals } from "../src/lifetimes/views";
import { captureErrors, mount, render, settle } from "./helpers";

beforeEach(() => {
  lifetimeLog.length = 0;
  signals.length = 0;
});

const connects = () => lifetimeLog.filter((l) => l.startsWith("connected"));

describe("a view's connected(vm, props, signal)", () => {
  it("runs once, after the first commit and before the first rendered(), with the DOM, the ViewModel and the props (LC-15)", async () => {
    render(LifetimeView, { title: "T" }, { label: "a" });
    await settle();
    expect(lifetimeLog.slice(0, 2)).toEqual(["connected T T a", "rendered"]);
  });

  it("is handed the live props: a watch in it sees a prop change, and it does not connect again (LC-17)", async () => {
    const el = render(LifetimeView, { title: "T" }, { label: "a" }) as HTMLElement & { label: string };
    await settle();
    el.label = "b";
    await settle();
    expect(lifetimeLog).toContain("label b");
    expect(connects()).toHaveLength(1);
  });

  it("is not aborted by a move within the page (LC-16)", async () => {
    const el = render(LifetimeView, { title: "T" }, { label: "a" });
    await settle();
    const parent = el.parentElement!;
    el.remove();
    parent.append(el);
    await settle();
    expect(signals[0].aborted).toBe(false);
    expect(connects()).toHaveLength(1);
    expect(lifetimeLog).not.toContain("aborted");
  });

  it("aborts on teardown, stopping what was given the signal, and runs again with a fresh signal on reconnect (LC-16)", async () => {
    const el = render(LifetimeView, { title: "T" }, { label: "a" }) as HTMLElement & { label: string };
    const parent = el.parentElement!;
    await settle();
    el.remove();
    await settle();
    expect(signals[0].aborted).toBe(true);
    expect(lifetimeLog).toContain("aborted");
    lifetimeLog.length = 0;
    el.label = "c";
    await settle();
    await new Promise((r) => setTimeout(r, 40));
    expect(lifetimeLog).toEqual([]);
    parent.append(el);
    await settle();
    expect(signals).toHaveLength(2);
    expect(signals[1].aborted).toBe(false);
    expect(connects()).toHaveLength(1);
    el.remove();
    await settle();
  });

  it("can start timers with the signal", async () => {
    const el = render(LifetimeView, { title: "T" }, { label: "a" });
    await new Promise((r) => setTimeout(r, 45));
    expect(lifetimeLog.filter((l) => l === "tick").length).toBeGreaterThan(1);
    expect(lifetimeLog.filter((l) => l === "after")).toHaveLength(1);
    el.remove();
    await settle();
  });

  it("reports an error it throws, and keeps the view", async () => {
    let el!: HTMLElement;
    const errors = captureErrors(() => {
      el = render(LifetimeThrows, { title: "T" });
    });
    await settle();
    expect(el.querySelector("p")?.textContent).toBe("T");
    expect(errors.some((e) => e instanceof Error && e.message === "connected failed")).toBe(true);
  });

  it("waits for a ViewModel that is a promise, and never runs when removed before it arrives", async () => {
    let release!: (vm: { title: string }) => void;
    const answering = () => {
      const host = document.createElement("div");
      document.body.append(host);
      host.addEventListener(InjectEvent.type, (e) => {
        const event = e as InjectEvent<{ title: string }>;

        if (event.token !== metaOf(LifetimeView)!.token) return;
        event.answer(new Promise<{ title: string }>((r) => (release = r)));
        event.stopPropagation();
      });
      return host;
    };
    const el = mount("x-lifetime", undefined, answering());
    await settle();
    expect(lifetimeLog).toEqual([]);
    release({ title: "late" });
    await settle();
    expect(connects()).toEqual(["connected late late "]);
    el.remove();
    await settle();
    expect(signals[0].aborted).toBe(true);

    lifetimeLog.length = 0;
    const gone = mount("x-lifetime", undefined, answering());
    await settle();
    gone.remove();
    await settle();
    release({ title: "never" });
    await settle();
    expect(lifetimeLog).toEqual([]);
  });
});

describe("an abort listener that throws", () => {
  it("is reported, and the teardown goes on", async () => {
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => (errors.push(e.error), e.preventDefault());
    window.addEventListener("error", onError);
    try {
      const el = render(LifetimeView, { title: "T" }, { label: "a" });
      await settle();
      signals[0].addEventListener("abort", () => {
        throw new Error("listener failed");
      });
      el.remove();
      await settle();
      expect((el as unknown as { isSetUp: boolean }).isSetUp).toBe(false);
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(errors.map((e) => (e as Error).message)).toEqual(["listener failed"]);
  });
});

describe("a hot update", () => {
  it("ends what connected started and calls it again with a new signal", async () => {
    const el = render(LifetimeView, { title: "T" }, { label: "a" });
    await settle();
    refreshLive(LifetimeView);
    await settle();
    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    expect(connects()).toHaveLength(2);
    el.remove();
    await settle();
  });
});

describe("a hot update", () => {
  it("skips an element that was removed and waits for its teardown", async () => {
    const el = render(LifetimeView, { title: "T" }, { label: "a" });
    await settle();
    el.remove();
    refreshLive(LifetimeView);
    expect(signals).toHaveLength(1);
    await settle();
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
  });
});

describe("on the server", () => {
  it("never runs connected (LC-18)", async () => {
    document.documentElement.setAttribute("data-earkeep-render", "server");
    render(LifetimeView, { title: "T" }, { label: "a" });
    await settle();
    expect(connects()).toEqual([]);
    expect(lifetimeLog).toContain("rendered");
  });
});

describe("a teardown whose abort listener puts the element back", () => {
  it("leaves it connected, and connects it again", async () => {
    const el = render(LifetimeView, { title: "T" }, { label: "a" });
    const parent = el.parentElement!;
    await settle();
    signals[0].addEventListener("abort", () => parent.append(el));
    el.remove();
    await settle();
    await settle();
    expect(connects()).toHaveLength(2);
    expect(el.querySelector("p")).not.toBeNull();
  });
});

describe("a UIElement's connected(props, signal)", () => {
  it("runs after the first commit and aborts on teardown (LC-15)", async () => {
    const el = mount("x-lifetime-ui", (e) => ((e as unknown as { label: string }).label = "u"));
    await settle();
    expect(lifetimeLog).toEqual(["ui connected u u"]);
    el.remove();
    await settle();
    expect(lifetimeLog).toEqual(["ui connected u u", "ui aborted"]);
  });
});

describe("watch and effect with a signal", () => {
  it("dispose on abort, and make nothing when already aborted (LC-19)", async () => {
    const state = reactive({ n: 0 });
    const seen: number[] = [];
    const runs: number[] = [];
    const ctl = new AbortController();
    watch(
      () => state.n,
      (n) => seen.push(n),
      { signal: ctl.signal },
    );
    effect(() => runs.push(state.n), { signal: ctl.signal });
    state.n = 1;
    await flush();
    ctl.abort();
    state.n = 2;
    await flush();
    expect(seen).toEqual([1]);
    expect(runs).toEqual([0, 1]);

    const stale = vi.fn();
    watch(() => state.n, stale, { signal: ctl.signal })();
    effect(stale, { signal: ctl.signal })();
    state.n = 3;
    await flush();
    expect(stale).not.toHaveBeenCalled();
  });

  it("a returned dispose stops it before the abort", async () => {
    const state = reactive({ n: 0 });
    const seen: number[] = [];
    const ctl = new AbortController();
    const dispose = watch(
      () => state.n,
      (n) => seen.push(n),
      { signal: ctl.signal },
    );
    dispose();
    state.n = 1;
    await flush();
    expect(seen).toEqual([]);
  });
});

describe("every and after", () => {
  it("run on the clock and stop on abort (LC-20)", () => {
    vi.useFakeTimers();
    try {
      const ctl = new AbortController();
      const ticks = vi.fn();
      const once = vi.fn();
      every(10, ticks, ctl.signal);
      after(25, once, ctl.signal);
      vi.advanceTimersByTime(30);
      expect(ticks).toHaveBeenCalledTimes(3);
      expect(once).toHaveBeenCalledTimes(1);
      ctl.abort();
      vi.advanceTimersByTime(100);
      expect(ticks).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("after does not fire when aborted first", () => {
    vi.useFakeTimers();
    try {
      const ctl = new AbortController();
      const once = vi.fn();
      after(25, once, ctl.signal);
      ctl.abort();
      vi.advanceTimersByTime(100);
      expect(once).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("do nothing with a signal that is already aborted", () => {
    vi.useFakeTimers();
    try {
      const signal = AbortSignal.abort();
      const fn = vi.fn();
      every(10, fn, signal);
      after(10, fn, signal);
      vi.advanceTimersByTime(100);
      expect(fn).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
