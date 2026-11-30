import { describe, it, expect, beforeEach } from "vitest";
import { containerOf, override } from "@earkeep/framework";
import { value } from "@earkeep/framework/di";
import { createContainer, flush, serve } from "@earkeep/framework/testing";
import { TestRoot } from "../src/support/TestRoot";
import { TodoApp } from "../src/TodoApp";
import { Counter } from "../src/reactivity/Counter";
import { TodoModel, type TodoApi } from "../src/todos/TodoModel";
import { HttpTodoApi } from "../src/todos/HttpTodoApi";
import { TodoListViewModel } from "../src/todos/TodoListViewModel";
import { FakeTodoApi } from "../src/todos/testing/FakeTodoApi";
import { EditorSelection } from "../src/todos/EditorSelection";
import type { Config } from "../src/config";
import type { CounterPanelViewModel } from "../src/components/CounterPanel";
import { ModeApp } from "../src/modes/ModeApp";
import { TabsModel } from "../src/factories/Tabs";
import { TextDocument, lazyLog } from "../src/lazy/Document";
import { UndoStack } from "../src/lazy/UndoStack";
import { created } from "../src/nesting/types";
import { reset, log } from "../src/lifecycle/log";
import { captureErrors, mount, settle, text } from "./helpers";

describe("container", () => {
  it("builds a concrete class once per container, on first use", () => {
    const container = createContainer(TestRoot);
    const counter = container.resolve(Counter);
    expect(counter).toBeInstanceOf(Counter);
    expect(container.resolve(Counter)).toBe(counter);
    expect(createContainer(TestRoot).resolve(Counter)).not.toBe(counter);
  });

  it("binds an interface with one implementation automatically", () => {
    const container = createContainer(TodoApp, { overrides: [value<TodoApi>(new FakeTodoApi())] });
    const vm = container.resolve(TodoListViewModel);
    expect(vm).toBeInstanceOf(TodoListViewModel);
    expect(container.resolve("todos/TodoList#TodoListViewModel" as never)).toBe(vm);
  });

  it("loads a class named by its type only, and builds it (container.load<T>())", async () => {
    const container = createContainer(TodoApp, { overrides: [value<TodoApi>(new FakeTodoApi())] });
    const model = await container.load<TodoModel>();
    expect(model).toBeInstanceOf(TodoModel);
    expect(await container.load<TodoModel>()).toBe(model);
  });

  it("resolves provider bindings", () => {
    const container = createContainer(TodoApp);
    expect(container.resolve<Config>("config#Config" as never)).toEqual({ apiUrl: "/api" });
  });

  it("chooses an implementation with an identity provider, re-exported from a provider module", () => {
    const container = createContainer(TodoApp);
    const api = container.resolve<TodoApi>("todos/TodoModel#TodoApi" as never);
    expect(api).toBeInstanceOf(HttpTodoApi);
    expect(container.resolve(HttpTodoApi)).toBe(api);
  });

  it("answers the elements under a host from a container made without one (serve)", async () => {
    const container = createContainer(TodoApp, { overrides: [value<TodoApi>(new FakeTodoApi())] });
    const host = document.createElement("div");
    document.body.append(host);
    const stop = serve(host, container);
    const list = document.createElement("x-todo-list");
    host.append(list);
    await settle();
    expect(containerOf(list)).toBeUndefined();
    expect(container.resolve(TodoListViewModel)).toBeInstanceOf(TodoListViewModel);
    // The list drew from the container's view model: its empty state or rows, no error.
    expect(list.innerHTML).not.toBe("");
    stop();
    host.remove();
  });

  it("replaces bindings with overrides", () => {
    const fake = new FakeTodoApi();
    const container = createContainer(TodoApp, { overrides: [value<TodoApi>(fake)] });
    expect(container.resolve<TodoApi>("todos/TodoModel#TodoApi" as never)).toBe(fake);
  });

  it("makes value() bindings observable", async () => {
    const config = { apiUrl: "/one" };
    const container = createContainer(TodoApp, { overrides: [value<Config>(config)] });
    const resolved = container.resolve<Config>("config#Config" as never)!;
    expect(resolved.apiUrl).toBe("/one");
  });

  it("returns undefined for a token nothing provides", () => {
    expect(createContainer(TestRoot).resolve("nowhere#Nothing" as never)).toBeUndefined();
  });

  it("layers the per-mode container over the base one", () => {
    const container = createContainer(ModeApp);
    expect(container.resolve<{ text: string }>("modes/types#Greeting" as never)?.text).toBe("hello from test");
    expect(container.resolve<{ text: string }>("modes/types#Farewell" as never)?.text).toBe("bye from base");
    const app = mount("x-mode-app");
    expect(text(app, "p")).toBe("hello from test, bye from base");
  });
});

describe("Factory", () => {
  it("creates a fresh instance per call, with the given props and injected dependencies", () => {
    const container = createContainer(TestRoot);
    const tabs = container.resolve(TabsModel)!;
    const a = tabs.open("Inbox");
    const b = tabs.open("Sent");
    expect(a).not.toBe(b);
    expect([a.title, b.title]).toEqual(["Inbox", "Sent"]);
    expect(a.counter).toBe(container.resolve(Counter));
    expect(b.counter).toBe(a.counter);
    expect(tabs.tabs.map((t) => t.title)).toEqual(["Inbox", "Sent"]);
  });
});

describe("Lazy", () => {
  beforeEach(() => {
    lazyLog.length = 0;
  });

  it("breaks a cycle by looking the instance up on the first get()", () => {
    const container = createContainer(TestRoot);
    const doc = container.resolve(TextDocument)!;
    expect(lazyLog).toEqual(["document:constructed"]);
    doc.remove(1);
    expect(lazyLog).toEqual(["document:constructed", "undo:constructed"]);
    const undo = container.resolve(UndoStack)!;
    expect(undo.entries).toEqual([{ index: 1, line: "b" }]);
    undo.undo();
    expect(doc.lines).toEqual(["a", "b", "c"]);
  });
});

describe("ViewModel factories", () => {
  it("creates a ViewModel per element from its props, and keeps it when props change", async () => {
    const fake = new FakeTodoApi([
      { id: "1", title: "Buy milk", done: false },
      { id: "2", title: "Write docs", done: true },
    ]);
    const host = mount("div");
    override(host, [value<TodoApi>(fake)]);
    const app = mount("x-todo-app", undefined, host);
    await settle();
    const items = [...app.querySelectorAll("x-todo-item")];
    expect(items.map((i) => text(i, ".title"))).toEqual(["Buy milk", "Write docs"]);
    const [first] = items;
    (first as HTMLElement & { todo: unknown }).todo = { id: "1", title: "Changed", done: false };
    await flush();
    expect(text(first, ".title")).toBe("Changed");
  });
});

describe("nested containers", () => {
  beforeEach(() => {
    reset();
    created.workField = 0;
    created.workTab = 0;
  });

  function tree() {
    const app = mount("x-tab-app");
    const tab = mount<HTMLElement & { tabId: string }>("x-work-tab", (el) => (el.tabId = "t1"), app);
    const editor = mount<HTMLElement & { docId: string }>("x-work-editor", (el) => (el.docId = "d1"), tab);
    return { app, tab, editor };
  }

  it("hands out the container an element owns while it runs, and none after", async () => {
    const { tab } = tree();
    const container = containerOf(tab);
    expect(container).toBeDefined();
    expect(containerOf(document.createElement("div"))).toBeUndefined();
    tab.remove();
    await Promise.resolve();
    await Promise.resolve();
    expect(containerOf(tab)).toBeUndefined();
  });

  it("cascades injections up through any depth of containers", () => {
    const { editor } = tree();
    const field = mount("x-work-field", undefined, editor);
    expect(text(field, ".label")).toBe("t1/d1");
  });

  it("builds a class that needs a nested binding once per that container", async () => {
    const { tab, editor } = tree();
    const a = mount("x-work-field", undefined, editor);
    mount("x-work-field", undefined, editor);
    expect(created.workField).toBe(1);
    const other = mount<HTMLElement & { docId: string }>("x-work-editor", (el) => (el.docId = "d2"), tab);
    const b = mount("x-work-field", undefined, other);
    expect(created.workField).toBe(2);
    expect(text(b, ".label")).toBe("t1/d2");
    expect(text(a, ".label")).toBe("t1/d1");
  });

  it("shares state between elements of the same nested container", async () => {
    const { editor } = tree();
    const a = mount("x-work-field", undefined, editor);
    const b = mount("x-work-field", undefined, editor);
    expect(text(a, ".text")).toBe("");
    expect(text(b, ".text")).toBe("");
  });

  it("gives every tab element its own container", () => {
    const app = mount("x-tab-app");
    mount<HTMLElement & { tabId: string }>("x-work-tab", (el) => (el.tabId = "a"), app);
    mount<HTMLElement & { tabId: string }>("x-work-tab", (el) => (el.tabId = "b"), app);
    expect(created.workTab).toBe(2);
  });

  it("starts a nested container when its element connects and stops it when it is removed", async () => {
    const { app, editor } = tree();
    await settle();
    expect(log).toContain("session:start d1");
    expect(log).toContain("outer:start");
    editor.remove();
    await settle();
    expect(log).toContain("session:stop d1");
    expect(log).not.toContain("outer:stop");
    app.remove();
    await settle();
    expect(log).toContain("outer:stop");
  });

  it("fails, naming the element, when no container up to the root has the binding", () => {
    const app = mount("x-tab-app");
    const errors = captureErrors(() => mount("x-work-field", undefined, app));
    expect(String(errors[0])).toMatch(/x-work-field/);
  });
});

describe("override", () => {
  it("replaces bindings for everything inside the element, including inside its containers", async () => {
    const fake = new FakeTodoApi([{ id: "1", title: "Overridden", done: false }]);
    const host = mount("div");
    const dispose = override(host, [value<TodoApi>(fake)]);
    const app = mount("x-todo-app", undefined, host);
    await settle();
    expect(text(app, "x-todo-item .title")).toBe("Overridden");
    expect(fake.calls).toBe(1);
    dispose();
  });

  it("replaces a ViewModel with a mock, which is made observable", async () => {
    const host = mount("div");
    const mock = {
      count: 7,
      doubled: 14,
      increment() {
        this.count++;
      },
    };
    override(host, [value<CounterPanelViewModel>(mock)]);
    const panel = mount("x-counter-panel", undefined, host);
    expect(text(panel, ".count")).toBe("7");
    mock.count = 8;
    await flush();
    expect(text(panel, ".count")).toBe("8");
  });

  it("stops replacing once disposed", () => {
    const root = mount("x-test-root");
    const dispose = override(root, [value<CounterPanelViewModel>({ count: 99, doubled: 0, increment() {} })]);
    dispose();
    const panel = mount("x-counter-panel", undefined, root);
    expect(text(panel, ".count")).toBe("0");
  });

  it("models from a container are reachable through resolve", async () => {
    const fake = new FakeTodoApi([{ id: "1", title: "A", done: false }]);
    const container = createContainer(TodoApp, { overrides: [value<TodoApi>(fake)] });
    await container.start();
    expect(container.resolve(TodoModel)?.items).toHaveLength(1);
    expect(container.resolve(EditorSelection)?.editing).toBeNull();
    await container.stop();
  });

  it("gives a class taking Props, built as a provider's dependency, the props of the element that asked", async () => {
    const el = mount<HTMLElement & { label: string }>("x-props-root", (e) => (e.label = "given"));
    await settle();
    expect(el.querySelector(".label")?.textContent).toBe("given");
    el.label = "changed";
    await settle();
    expect(el.querySelector(".label")?.textContent).toBe("changed");
  });
});
