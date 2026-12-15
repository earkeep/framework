import { describe, it, expect } from "vitest";
import { flush } from "@earkeep/framework";
import { composeStories, container, fake } from "@earkeep/framework/testing";
import * as stories from "../src/todos/todo_list.stories";
import * as chipStories from "../src/ui/tag_chip.stories";
import { TodoApp } from "../src/todo_app";
import { TodoModel, type TodoApi } from "../src/todos/todo_model";
import { TodoListViewModel } from "../src/todos/todo_list_view_model";
import { TodoItem } from "../src/todos/todo_item";
import { FakeTodoApi } from "../src/todos/testing/fake_todo_api";
import * as app from "../src/todo_app.services";
import * as editor from "../src/todos/todo_editor.services";
import { render, text } from "./helpers";

const fakeApi = new FakeTodoApi([{ id: "1", title: "Buy milk", done: false }]);

describe("the examples from the docs", () => {
  it("tests ViewModels and models as plain classes (VW-6)", async () => {
    const todos = new TodoModel(new FakeTodoApi());
    await todos.start(new AbortController().signal);
    const vm = new TodoListViewModel(todos);
    vm.draft = "Buy milk";
    vm.add();
    expect(vm.remaining).toBe(1);
    expect(vm.draft).toBe("");
  });

  it("tests the real wiring with container (TST-4)", async () => {
    const tree = container(TodoApp, { real: [app, editor], fakes: [fake<TodoApi>(fakeApi)] });
    tree.get(TodoModel);
    await tree.settle();
    expect(tree.get(TodoModel).items).toHaveLength(1);
    tree.dispose();
  });

  it("reuses stories (TST-5)", async () => {
    const { WithItems, FromApi } = composeStories(stories);
    expect((await WithItems()).querySelectorAll("x-todo-item")).toHaveLength(2);
    expect((await FromApi()).textContent).toContain("From the fake API");
  });
});

describe("composeStories", () => {
  it("returns one function per story (TST-5)", () => {
    expect(Object.keys(composeStories(stories)).sort()).toEqual(["Empty", "FromApi", "Loading", "WithItems", "WithItemsCompact"]);
  });

  it("renders a vm story with its mock (GAL-2)", async () => {
    const { Loading, Empty } = composeStories(stories);
    expect(text(await Loading(), ".loading")).toBe("Loading…");
    expect(text(await Empty(), ".remaining")).toBe("0 left");
  });

  it("gives child view elements their ViewModel from nested (GAL-3)", async () => {
    const { WithItems } = composeStories(stories);
    const el = await WithItems();
    expect([...el.querySelectorAll("x-todo-item .title")].map((t) => t.textContent)).toEqual(["Buy milk", "Write docs"]);
  });

  it("falls back to the first story of the child's own stories module (GAL-3)", async () => {
    const { WithItemsCompact } = composeStories(stories);
    const compact = await WithItemsCompact();
    expect(compact.localName).toBe("x-todo-list-compact");
    expect(compact.querySelectorAll("ol.compact li")).toHaveLength(2);

    const { Empty } = composeStories(stories);
    const el = await Empty();
    const item = document.createElement("x-todo-item");
    el.append(item);
    expect(text(item, ".title")).toBe("Fallback item");
  });

  it("renders the real services in a story over fakes (GAL-4)", async () => {
    const { FromApi } = composeStories(stories);
    const el = await FromApi();
    expect(text(el, "x-todo-item .title")).toBe("From the fake API");
    expect(text(el, ".remaining")).toBe("1 left");
  });

  it("renders a mock that reacts to interaction (GAL-2)", async () => {
    const { Empty } = composeStories(stories);
    const el = await Empty();
    const input = el.querySelector("input")!;
    input.value = "typed";
    input.dispatchEvent(new Event("input"));
    await flush();
    expect(el.querySelector("button")!.hasAttribute("disabled")).toBe(false);
  });

  it("renders UI element stories with their props", async () => {
    const { Plain, Removable } = composeStories(chipStories);
    expect(text(await Plain(), ".tag")).toBe("urgent");
    expect((await Plain()).querySelector("button")).toBeNull();
    expect((await Removable()).querySelector("button")).not.toBeNull();
  });
});

describe("render", () => {
  it("renders a view element with a mock and props", () => {
    const el = render(
      TodoItem,
      { title: "Mocked", done: true, tags: ["a"], toggle() {}, edit() {} },
      { todo: { id: "1", title: "ignored", done: false } },
    );
    expect(text(el, ".title")).toBe("Mocked");
    expect(el.querySelector("label")!.className).toBe("done");
    expect(el.isConnected).toBe(true);
  });
});
