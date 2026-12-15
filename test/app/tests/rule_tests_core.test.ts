/** Black-box tests for rules of reactivity, DI, lifecycle and testing that no other test asserts: each title cites its rule. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { effect, flush, watch } from "@earkeep/framework";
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
  it("keeps a readonly primitive a plain property that tracks nothing, and a changing field tracked (RX-4)", async () => {
    const fixed = new Fixed();
    const id = Object.getOwnPropertyDescriptor(fixed, "id")!;
    expect(id.get).toBeUndefined();
    expect(id.value).toBe(7);
    expect(typeof Object.getOwnPropertyDescriptor(fixed, "name")!.get).toBe("function");
    const seen: unknown[] = [];
    const stop = effect(() => void seen.push(`${fixed.id} ${fixed.name}`));
    fixed.name = "second";
    await flush();
    expect(seen).toEqual(["7 first", "7 second"]);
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
    expect(ruleLog).toEqual(["load begins, aborted=false", "load cancelled, aborted=true"]);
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
  it("tells a watch once, from where the value started to where it ended (RX-8)", async () => {
    const board = new Board();
    ["c", "a", "b"].forEach((t) => board.add(t));
    await flush();
    const seen: string[] = [];
    const stop = watch(
      () => board.titles,
      (value, previous) => seen.push(`${previous} > ${value}`),
    );
    board.cards.splice(0, 1);
    await flush();
    board.cards.sort((x, y) => (x.title < y.title ? 1 : -1));
    await flush();
    board.cards.reverse();
    await flush();
    stop();
    expect(seen).toEqual(["c,a,b > a,b", "a,b > b,a", "b,a > a,b"]);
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
