import { describe, it, expect, vi } from "vitest";
import { provide } from "@earkeep/framework";
import { flush } from "@earkeep/framework/testing";
import type { TodoApi } from "../src/todos/todo_model";
import { FakeTodoApi } from "../src/todos/testing/fake_todo_api";
import type { CounterPanelViewModel } from "../src/components/counter_panel";
import { mount, settle, text } from "./helpers";

describe("ViewModel factories", () => {
  it("creates a ViewModel per element from its props, and keeps it when props change", async () => {
    const fake = new FakeTodoApi([
      { id: "1", title: "Buy milk", done: false },
      { id: "2", title: "Write docs", done: true },
    ]);
    const host = mount("div");
    provide<TodoApi>(host, fake);
    const app = mount("x-todo-app", undefined, host);
    // The services and the views load as modules, which a browser fetches.
    await vi.waitFor(() => expect(app.querySelectorAll("x-todo-item .title")).toHaveLength(2));
    await settle();
    const items = [...app.querySelectorAll("x-todo-item")];
    expect(items.map((i) => text(i, ".title"))).toEqual(["Buy milk", "Write docs"]);
    const [first] = items;
    (first as HTMLElement & { todo: unknown }).todo = { id: "1", title: "Changed", done: false };
    await flush();
    expect(text(first, ".title")).toBe("Changed");
  });
});

describe("provide", () => {
  it("replaces what a boundary is for everything inside the element, including inside its views", async () => {
    const fake = new FakeTodoApi([{ id: "1", title: "Supplied", done: false }]);
    const host = mount("div");
    const dispose = provide<TodoApi>(host, fake);
    const app = mount("x-todo-app", undefined, host);
    await settle();
    expect(text(app, "x-todo-item .title")).toBe("Supplied");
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
    provide<CounterPanelViewModel>(host, mock);
    const panel = mount("x-counter-panel", undefined, host);
    expect(text(panel, ".count")).toBe("7");
    mock.count = 8;
    await flush();
    expect(text(panel, ".count")).toBe("8");
  });

  it("stops replacing once disposed", () => {
    const root = mount("x-test-root");
    const dispose = provide<CounterPanelViewModel>(root, { count: 99, doubled: 0, increment() {} });
    dispose();
    const panel = mount("x-counter-panel", undefined, root);
    expect(text(panel, ".count")).toBe("0");
  });

  it("gives a class taking Props, built as a service's dependency, the props of the element that asked", async () => {
    const el = mount<HTMLElement & { label: string }>("x-props-root", (e) => (e.label = "given"));
    await settle();
    expect(el.querySelector(".label")?.textContent).toBe("given");
    el.label = "changed";
    await settle();
    expect(el.querySelector(".label")?.textContent).toBe("changed");
  });
});
