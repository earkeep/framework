/**
 * Paths of the runtime that working apps rarely take: misuse that should fail clearly, hooks that throw,
 * modules that do not arrive, and the parts of the testing helpers only a mistake reaches.
 */
import { describe, it, expect, afterEach } from "vitest";
import { InjectEvent } from "@earkeep/framework/di";
import { mountStory } from "../../../src/stories.ts";
import { mock } from "@earkeep/framework/testing";
import type { Token } from "../../../src/container.ts";
import { provide } from "../../../src/provide.ts";
import { metaOf } from "../../../src/element.ts";
import { effect } from "../../../src/reactivity.ts";
import { compiled, htmlCompiled, planStrings, render } from "../../../src/template.ts";
import { flushRenders, noteRendered, scheduleRender } from "../../../src/scheduler.ts";
import { reportError } from "../../../src/errors.ts";
import { PendingTaskEvent, serverState, writeState } from "../../../src/server_render.ts";
import { __ekStories, registry } from "../../../src/internal.ts";
import { TodoList } from "../src/todos/todo_list";
import { settle } from "./helpers";

const options = { host: null };

/** Errors reported to window while `fn` and the renders after it run. */
async function reported(fn: () => unknown): Promise<unknown[]> {
  const errors: unknown[] = [];
  const onError = (e: ErrorEvent) => {
    errors.push(e.error);
    e.preventDefault();
  };
  addEventListener("error", onError);
  try {
    await fn();
    await settle();
  } finally {
    removeEventListener("error", onError);
  }
  return errors;
}

afterEach(() => document.documentElement.removeAttribute("data-earkeep-render"));

describe("provide()", () => {
  it("needs a processed element class", () => {
    expect(() => provide(document.body, class Plain {} as never, {})).toThrow(/Plain was not processed/);
  });

  it("leaves other tokens, and ones answered already, to whoever answers them", () => {
    const host = document.body.appendChild(document.createElement("div"));
    const vm = { todos: [] };
    const dispose = provide(host, TodoList, () => vm as never);
    const other = new InjectEvent("rare:Other" as Token, host);
    host.dispatchEvent(other);
    expect(other.handled).toBe(false);
    const answered = new InjectEvent(metaOf(TodoList)!.token as Token, host);
    answered.handled = true;
    answered.instance = "earlier";
    host.dispatchEvent(answered);
    expect(answered.instance).toBe("earlier");
    dispose();
  });
});

describe("rendered() hooks", () => {
  it("calls rendered() of a plain host, and reports one that throws", async () => {
    const seen: string[] = [];
    noteRendered({ rendered: () => seen.push("plain") });
    expect(seen).toEqual(["plain"]);
    const errors = await reported(() =>
      noteRendered({
        rendered() {
          throw new Error("rendered failed");
        },
      }),
    );
    expect(String(errors[0])).toContain("rendered failed");
  });

  it("runs what a rendered() hook queues within the same run (RX-14)", async () => {
    const seen: string[] = [];
    const host = { rendered: () => scheduleRender(() => seen.push("queued by rendered()")) };
    scheduleRender(() => noteRendered(host));
    await flushRenders();
    expect(seen).toEqual(["queued by rendered()"]);
  });
});

describe("element modules a template loads", () => {
  it("reports a module that fails to load, and lets a server render wait for it (SSR-17)", async () => {
    const plan = planStrings(["<x-rare-never-defined></x-rare-never-defined>"]);
    const failing = () => Promise.reject(new Error("module missing"));
    const errors = await reported(() =>
      render(
        htmlCompiled(compiled(plan.html, plan.parts, plan.single, undefined, { "x-rare-never-defined": failing }), []),
        document.body.appendChild(document.createElement("div")),
        options,
      ),
    );
    expect(String(errors[0])).toContain("module missing");

    document.documentElement.setAttribute("data-earkeep-render", "server");
    const tasks: Promise<void>[] = [];
    const onTask = (e: Event) => tasks.push((e as PendingTaskEvent).complete);
    document.addEventListener("pending-task", onTask);
    try {
      const later = planStrings(["<x-rare-later></x-rare-later>"]);
      render(
        htmlCompiled(compiled(later.html, later.parts, later.single, undefined, { "x-rare-later": () => Promise.resolve() }), []),
        document.body.appendChild(document.createElement("div")),
        options,
      );
    } finally {
      document.removeEventListener("pending-task", onTask);
    }
    expect(tasks).toHaveLength(1);
    await tasks[0];
  });

  it("checks in development that each part of a compiled template is where its plan says", () => {
    const onText = compiled("<p>text</p>", [[0, 0, [0], "class", ["", ""]]], 1);
    const noMarker = compiled("<p><i></i></p>", [[0, 0, [0]]], 1);
    expect(() => render(htmlCompiled(onText, ["x"]), document.createElement("div"), options)).toThrow(
      /Template part 0 is not on an element/,
    );
    expect(() => render(htmlCompiled(noMarker, ["x"]), document.createElement("div"), options)).toThrow(
      /Template part 0 is not on a marker/,
    );
  });
});

describe("the testing helpers", () => {
  it("mock() makes a plain object observable in place (RX-18, TST-6)", async () => {
    const state = mock({ count: 0 });
    const seen: number[] = [];
    effect(() => void seen.push(state.count));
    state.count = 1;
    await flushRenders();
    expect(seen).toEqual([0, 1]);
  });
});

describe("server state", () => {
  it("reads an empty state script as no state, and writes into the script already there", () => {
    const script = document.body.appendChild(
      Object.assign(document.createElement("script"), { id: "earkeep-state", type: "application/json" }),
    );
    expect(serverState()).toEqual({});
    writeState({ a: 1 });
    writeState({ b: 2 });
    expect(document.querySelectorAll("script#earkeep-state")).toHaveLength(1);
    expect(JSON.parse(script.textContent!)).toEqual({ b: 2 });
    script.remove();
  });
});

describe("reporting", () => {
  it("reports what was thrown though it is not an Error", async () => {
    const errors: string[] = [];
    const onError = (e: ErrorEvent) => {
      errors.push(e.message);
      e.preventDefault();
    };
    addEventListener("error", onError);
    try {
      reportError("plain text", null);
    } finally {
      removeEventListener("error", onError);
    }
    expect(errors).toEqual(["plain text"]);
  });
});

describe("stories without a container", () => {
  it("takes a story's view model from a function, or from the first story of its module that has one", async () => {
    const fromFunction = await mountStory(TodoList, { vm: () => ({ todos: [], loading: true }) } as never);
    expect(fromFunction.element.isConnected).toBe(true);
    fromFunction.dispose();
    const saved = registry.stories;
    // A module whose stories have no view model is passed over for one that has.
    __ekStories([
      { file: "src/Bare.stories.ts", module: { default: { title: "Bare", component: TodoList }, Plain: {} }, order: ["default", "Plain"] },
      ...(saved ?? []),
    ] as never);
    try {
      const fallback = await mountStory(TodoList, {} as never);
      expect(fallback.element.isConnected).toBe(true);
      fallback.dispose();
    } finally {
      registry.stories = saved;
    }
  });
});
