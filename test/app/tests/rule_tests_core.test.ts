/** Black-box tests for rules of reactivity, DI, lifecycle and testing that no other test asserts: each title cites its rule. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { effect, flush } from "@earkeep/framework";
import { createObserver, runTracked } from "../../../src/reactivity.ts";
import { mountStory } from "@earkeep/framework/testing";
import { Fixed, ruleLog } from "../src/rule_tests/models";
import "../src/rule_tests/views";
import { RenderedProbe, renderedLog } from "../src/lifetimes/rendered_probe";
import { TodoList } from "../src/todos/todo_list";
import { Board } from "../src/reactivity/board";
import { mount, render, settle, text } from "./helpers";

beforeEach(() => {
  ruleLog.length = 0;
  renderedLog.length = 0;
});

/** The errors reported while `fn` runs and settles (a failed start() is reported, not thrown). */
async function reportedDuring(fn: () => Promise<void>) {
  const errors: unknown[] = [];
  const on = (e: ErrorEvent) => (e.preventDefault(), void errors.push(e.error));
  window.addEventListener("error", on);
  try {
    await fn();
  } finally {
    window.removeEventListener("error", on);
  }
  return errors.map((e) => (e instanceof Error ? e.message : String(e)));
}

describe("fields", () => {
  it("keeps a readonly primitive a plain property that tracks nothing, and a readonly object and a changing field tracked (RX-4)", async () => {
    const fixed = new Fixed();
    const id = Object.getOwnPropertyDescriptor(fixed, "id")!;
    expect(id.get).toBeUndefined();
    expect(id.value).toBe(7);
    expect(typeof Object.getOwnPropertyDescriptor(fixed, "name")!.get).toBe("function");
    expect(typeof Object.getOwnPropertyDescriptor(fixed, "tags")!.get).toBe("function");
    const seen: unknown[] = [];
    const stop = effect(() => void seen.push(`${fixed.id} ${fixed.name} ${fixed.tags.join()}`));
    fixed.name = "second";
    await flush();
    fixed.tags.push("b");
    await flush();
    expect(seen).toEqual(["7 first a", "7 second a", "7 second a,b"]);
    stop();
  });
});

describe("rendered()", () => {
  it("tracks nothing: what render read draws again and calls it after, what only it read does not (RX-14)", async () => {
    const vm = { drawn: "a", extra: "x" };
    render(RenderedProbe, vm);
    await settle();
    expect(renderedLog).toEqual(["render a", "rendered x"]);
    renderedLog.length = 0;
    vm.extra = "y";
    await settle();
    expect(renderedLog).toEqual([]);
    vm.drawn = "b";
    await settle();
    expect(renderedLog).toEqual(["render b", "rendered y"]);
  });
});

describe("a view with its own services that start with a signal", () => {
  it("aborts the signal of a start() that is still running when its view goes away (LC-5)", async () => {
    const host = mount("div");
    const errors = await reportedDuring(async () => {
      const view = mount("x-guarded", undefined, host);
      // The services of the first overlay load as a module, which a browser fetches.
      await vi.waitFor(() => expect(ruleLog).toEqual(["load begins, aborted=false"]));
      await settle();
      expect(ruleLog).toEqual(["load begins, aborted=false"]);
      expect(text(view, ".data")).toBe("none");
      host.remove();
      await settle();
    });
    // Whatever the order of their microtasks, the signal was aborted when stop() ran, and the load heard it.
    expect(ruleLog).toHaveLength(3);
    expect(ruleLog).toEqual(expect.arrayContaining(["load begins, aborted=false", "load cancelled, aborted=true", "stop, aborted=true"]));
    expect(errors).toEqual(["Flaky.start() failed: flaky failed"]);
  });

  it("gives Started the failure of a start() as a rejection, and reports it by the service's name (DI-21, LC-4)", async () => {
    const view = mount("x-guarded");
    const errors = await reportedDuring(() =>
      vi.waitFor(() => expect(text(view, ".state")).toBe("flaky rejected: Flaky.start() failed: flaky failed")),
    );
    await settle();
    expect(text(view, ".state")).toBe("flaky rejected: Flaky.start() failed: flaky failed");
    expect(errors).toEqual(["Flaky.start() failed: flaky failed"]);
  });
});

describe("a ViewModel's connected(signal)", () => {
  it("is aborted at the moment disconnected() is called, just before it (LC-14)", async () => {
    const view = mount("x-signal");
    await vi.waitFor(() => expect(text(view, "i")).toBe("online"));
    expect(ruleLog).toEqual(["connected, aborted=false"]);
    view.remove();
    await settle();
    expect(ruleLog).toEqual(["connected, aborted=false", "abort listener", "disconnected, aborted=true"]);
  });

  it("works as before when connected() does not take the signal (LC-14)", async () => {
    const view = mount("x-quiet");
    await vi.waitFor(() => expect(text(view, "i")).toBe("online"));
    view.remove();
    await settle();
    expect(ruleLog).toEqual(["quiet connected", "quiet disconnected"]);
  });
});

describe("a ViewModel that takes Props", () => {
  it("is built once for each element, and sees the props when they are set again without being built again (VW-7, VW-8)", async () => {
    const a = mount<HTMLElement & { label: string }>("x-probe", (el) => (el.label = "a"));
    const b = mount<HTMLElement & { label: string }>("x-probe", (el) => (el.label = "b"));
    await vi.waitFor(() => expect(text(b, "b")).toBe("shows b"));
    expect(text(a, "b")).toBe("shows a");
    expect(ruleLog).toEqual(["built for a", "built for b"]);
    a.label = "c";
    await settle();
    expect(text(a, "b")).toBe("shows c");
    expect(text(b, "b")).toBe("shows b");
    expect(ruleLog).toEqual(["built for a", "built for b"]);
  });
});

describe("an array method that makes several writes", () => {
  // White-box: every public way of watching is queued, so only a plain observer, told at the end of the write itself, can count notifications.
  it("tells what read the array once when it is done, for splice, sort and reverse (RX-8)", () => {
    const board = new Board();
    ["c", "a", "b", "d"].forEach((t) => board.add(t));
    let told = 0;
    const observer = createObserver(() => told++);
    const read = () => runTracked(observer, () => board.cards.map((c) => c.title).join());
    expect(read()).toBe("c,a,b,d");
    board.cards.splice(0, 2);
    expect(told).toBe(1);
    expect(read()).toBe("b,d");
    board.cards.push({ id: 90, title: "a", done: false, labels: [] });
    told = 0;
    board.cards.sort((x, y) => (x.title < y.title ? -1 : 1));
    expect(told).toBe(1);
    expect(read()).toBe("a,b,d");
    told = 0;
    board.cards.reverse();
    expect(told).toBe(1);
    expect(read()).toBe("d,b,a");
  });
});

describe("a story whose vm is a function", () => {
  it("builds the mock again for each mount (GAL-2)", async () => {
    let built = 0;
    const story = {
      vm: () => {
        built++;
        return { items: [], remaining: 0, loading: true, draft: "", add() {} };
      },
    };
    const a = await mountStory(TodoList, story as never);
    const b = await mountStory(TodoList, story as never);
    expect(built).toBe(2);
    expect(text(a.element, ".loading")).toBe("Loading…");
    expect(text(b.element, ".loading")).toBe("Loading…");
    a.dispose();
    b.dispose();
  });
});

describe("services whose view is built with them", () => {
  it("throws a dependency cycle naming the whole chain and, by the interface asked for, where a Lazy would break it (DI-7)", async () => {
    const errors: unknown[] = [];
    const on = (e: ErrorEvent) => (e.preventDefault(), void errors.push(e.error));
    window.addEventListener("error", on);
    try {
      mount("x-cycle");
      await vi.waitFor(() => expect(errors.length).toBeGreaterThan(0));
    } finally {
      window.removeEventListener("error", on);
    }
    const messages = errors.flatMap((e) => [e, (e as Error).cause]).map((e) => (e instanceof Error ? e.message : ""));
    expect(messages.join("\n")).toContain("Dependency cycle: Ping → Pong → Ping. Inject Lazy<Pinger> in Pong to break it.");
  });

  it("disposes the watch of a start()'s synchronous part before its stop(), and not one made after an await (RX-16, LC-7)", async () => {
    const host = mount("div");
    const view = mount("x-watch", undefined, host);
    await vi.waitFor(() => expect(view.querySelector("button")).not.toBeNull());
    await settle();
    view.querySelector("button")!.click();
    await settle();
    expect(ruleLog).toEqual(["sync watch 1", "late watch 1"]);
    ruleLog.length = 0;
    host.remove();
    await settle();
    // Written in stop(): the watch made before the first await is already gone, the one made after it is still there.
    expect(ruleLog).toEqual(["stop begins", "late watch 100", "stop done"]);
  });

  it("builds a Lazy on its first get() and the same instance after, and a Factory instance for each props (DI-19, DI-20)", async () => {
    const view = mount("x-lazy");
    await vi.waitFor(() => expect(text(view, "p")).toBe("lazy"));
    await settle();
    expect(ruleLog).toEqual([]);
    (view.querySelector(".later") as HTMLButtonElement).click();
    await settle();
    expect(text(view, "p")).toBe("same later");
    expect(ruleLog).toEqual(["later built"]);
    (view.querySelector(".items") as HTMLButtonElement).click();
    await settle();
    expect(text(view, "p")).toBe("items 1 2 different");
  });

  it("starts a service after its dependency's start() was called, not after it finished (LC-2)", async () => {
    mount("x-order");
    await vi.waitFor(() => expect(ruleLog).toEqual(["stuck begins", "dependent started"]));
  });
});
