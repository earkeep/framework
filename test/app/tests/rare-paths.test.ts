/**
 * Paths of the runtime that working apps rarely take: misuse that should fail clearly, hooks that throw,
 * modules that do not arrive, and the parts of the testing helpers only a mistake reaches.
 */
import { describe, it, expect, afterEach } from "vitest";
import { InjectEvent, value } from "@earkeep/framework/di";
import { mountStory } from "../../../src/stories.ts";
import { mock, serve, createContainer } from "@earkeep/framework/testing";
import { ContainerImpl, attachContainer, override, registerMaker, type Token } from "../../../src/container.ts";
import { provide } from "../../../src/provide.ts";
import { metaOf } from "../../../src/element.ts";
import { effect, reactive } from "../../../src/reactivity.ts";
import { compiled, htmlCompiled, planStrings, render } from "../../../src/template.ts";
import { flushRenders, noteRendered, reportError, scheduleRender } from "../../../src/scheduler.ts";
import { PendingTaskEvent, serverState, writeState } from "../../../src/ssr.ts";
import { __ekStories, registry } from "../../../src/internal.ts";
import { TodoList } from "../src/todos/TodoList";
import { TodoModel, type TodoApi } from "../src/todos/TodoModel";
import { TodoApp } from "../src/TodoApp";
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

describe("containers asked wrongly", () => {
  it("cannot make a factory of what is not a class", () => {
    expect(() => new ContainerImpl({}).factory("rare:NotAClass")).toThrow(/Factory<.*NotAClass>, which is not a class/);
  });

  it("load() needs the plugin to name its type, and a class the container builds", async () => {
    const container = new ContainerImpl({});
    await expect(container.load()).rejects.toThrow(/needs the framework's Vite plugin/);
    await expect(container.load("rare:Nothing")).rejects.toThrow(/the container builds no .*Nothing/);
  });
});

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

  it("runs what a rendered() hook queues within the same run", async () => {
    const seen: string[] = [];
    const host = { rendered: () => scheduleRender(() => seen.push("queued by rendered()")) };
    scheduleRender(() => noteRendered(host));
    await flushRenders();
    expect(seen).toEqual(["queued by rendered()"]);
  });
});

describe("element modules a template loads", () => {
  it("reports a module that fails to load, and lets a server render wait for it", async () => {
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
  it("mock() makes a plain object observable in place", async () => {
    const state = mock({ count: 0 });
    const seen: number[] = [];
    effect(() => void seen.push(state.count));
    state.count = 1;
    await flushRenders();
    expect(seen).toEqual([0, 1]);
  });

  it("serve() leaves to the containers above what its container does not build, and passes on its errors", async () => {
    const container = createContainer(TodoApp);
    const host = document.body.appendChild(document.createElement("div"));
    const stop = serve(host, container);
    const unknown = new InjectEvent("rare:Unknown" as Token, host);
    host.dispatchEvent(unknown);
    expect(unknown.handled).toBe(false);
    await container.stop();
    const after = new InjectEvent(metaOf(TodoList)!.token as Token, host);
    host.dispatchEvent(after);
    expect(String(after.error)).toContain("This container has stopped");
    stop();
  });
});

describe("stories with a container", () => {
  const working: TodoApi = { list: async () => [], save: async () => {} };

  it("does not mount a story whose models fail to start, and reports why", async () => {
    const failing: TodoApi = { list: () => Promise.reject(new Error("offline")), save: async () => {} };
    let mounting: Promise<unknown> = Promise.resolve();
    const errors = await reported(async () => {
      mounting = mountStory(TodoList, { container: [value<TodoApi>(failing)] } as never);
      await mounting.catch(() => {});
    });
    await expect(mounting).rejects.toThrow(/TodoModel.start\(\) failed: offline/);
    expect(String(errors[0])).toContain("offline");
  });

  it("still mounts a story whose model fails to start once the story is up", async () => {
    class LateFailer {
      start() {
        throw new Error("late start failed");
      }
    }
    registerMaker("rare:LateFailer", () => new LateFailer());
    const mounted = await mountStory(TodoList, {
      container: [value<TodoApi>(working)],
      play: (el: HTMLElement) => void el.dispatchEvent(new InjectEvent("rare:LateFailer" as Token, el)),
    } as never);
    expect(mounted.element.isConnected).toBe(true);
    mounted.dispose();
  });

  it("disposes a story though its models fail to stop", async () => {
    const proto = TodoModel.prototype as unknown as { stop?: () => void };
    proto.stop = () => {
      throw new Error("cannot stop");
    };
    try {
      const mounted = await mountStory(TodoList, { container: [value<TodoApi>(working)] } as never);
      expect(() => mounted.dispose()).not.toThrow();
      await settle();
      expect(mounted.host.isConnected).toBe(false);
    } finally {
      delete proto.stop;
    }
  });
});

describe("containers, less common", () => {
  /** A container module as the plugin writes it: providers and eager classes. */
  const moduleWith = (providers: Record<string, () => unknown>, eager: string[] = []) =>
    ({
      __ekContainer: { providers: Object.entries(providers).map(([token, make]) => ({ token, make })), eager, file: "rare.container.ts" },
    }) as never;
  const binding = (token: string, v: unknown) => ({ token, value: v, __binding: true as const });

  it("takes the override nearest to it, and its own over any above", () => {
    const outer = document.body.appendChild(document.createElement("div"));
    const inner = outer.appendChild(document.createElement("div"));
    const el = inner.appendChild(document.createElement("div"));
    override(outer, [binding("rare:Theme", "outer")]);
    override(inner, [binding("rare:Theme", "inner")]);
    expect(new ContainerImpl({ element: el }).lookup("rare:Theme", null)).toBe("inner");
    expect(new ContainerImpl({ element: el, overrides: [binding("rare:Theme", "own")] }).lookup("rare:Theme", null)).toBe("own");
  });

  it("leaves to the containers above what it does not build, and fails when none of them does", () => {
    const outer = document.body.appendChild(document.createElement("div"));
    const inner = outer.appendChild(document.createElement("div"));
    attachContainer(outer, moduleWith({}), reactive({}));
    const below = new ContainerImpl({ element: inner }) as unknown as { require(token: string, requester: null, by: string): unknown };
    expect(() => below.require("rare:Missing", null, "a test")).toThrow(/a test needs .*Missing, and nothing provides it/);
  });

  it("keeps what a provider returns, also when it is not an object", () => {
    const container = new ContainerImpl({ module: moduleWith({ "rare:Answer": () => 42 }) });
    expect(container.lookup("rare:Answer", null)).toBe(42);
    expect(container.lookup("rare:Answer", null)).toBe(42);
  });

  it("builds a lazy dependency once, on its first get()", () => {
    let builds = 0;
    registerMaker("rare:Heavy", () => ({ n: ++builds }));
    registerMaker("rare:UsesHeavy", (c) => ({ heavy: c.lazy("rare:Heavy") }));
    const user = new ContainerImpl({}).lookup("rare:UsesHeavy", null) as { heavy: { get(): { n: number } } };
    expect(builds).toBe(0);
    expect(user.heavy.get()).toBe(user.heavy.get());
    expect(builds).toBe(1);
  });

  it("says what a start() threw, though it was not an Error", async () => {
    registerMaker("rare:Stringy", () => ({
      start() {
        throw "plain text";
      },
    }));
    await expect(new ContainerImpl({ module: moduleWith({}, ["rare:Stringy"]) }).start()).rejects.toThrow(/start\(\) failed: plain text/);
  });

  it("is started, with nothing begun, before start()", async () => {
    registerMaker("rare:Startable", () => ({ start() {} }));
    const container = new ContainerImpl({});
    container.lookup("rare:Startable", null);
    await expect(container.whenStarted()).resolves.toBeUndefined();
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
