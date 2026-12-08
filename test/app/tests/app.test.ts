import { describe, it, expect, beforeEach, vi } from "vitest";
import { provide } from "@earkeep/framework";
import { flush } from "@earkeep/framework/testing";
import type { TodoApi } from "../src/todos/todo_model";
import { FakeTodoApi } from "../src/todos/testing/fake_todo_api";
import { mount, settle, text } from "./helpers";

// The first overlay of a view loads its services: draw the app once so each test starts with them in hand.
await (async () => {
  const host = mount("div");
  provide<TodoApi>(host, new FakeTodoApi());
  mount("x-todo-app", undefined, host);
  await settle();
  host.remove();
})();

let api: FakeTodoApi;
let app: HTMLElement;
let firstRender: string | null;
let release: () => void;

const titles = () => [...app.querySelectorAll("x-todo-item .title")].map((t) => t.textContent);

beforeEach(async () => {
  api = new FakeTodoApi([
    { id: "1", title: "Buy milk", done: false, tags: ["home"] },
    { id: "2", title: "Write docs", done: true },
  ]);
  const held = new Promise<void>((resolve) => (release = resolve));
  const list = api.list.bind(api);
  api.list = async () => (await held, list());
  const host = mount("div");
  provide<TodoApi>(host, api);
  app = mount("x-todo-app", undefined, host);
  // The list is held back until the first frame was read, so that frame is "Loading…" however long the services
  // take to start. Wait on the condition itself, in macrotasks (a loaded machine loads the overlay late), bounded by time.
  const deadline = Date.now() + 20_000;
  while (!app.querySelector("x-todo-list")) {
    if (Date.now() > deadline) throw new Error("x-todo-list was not drawn within 20 s");
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  firstRender = text(app, "x-todo-list");
  release();
}, 30_000);

describe("the todo app", () => {
  it("shows loading, then the todos from the API", async () => {
    expect(firstRender).toBe("Loading…");
    await settle();
    expect(titles()).toEqual(["Buy milk", "Write docs"]);
    expect(text(app, ".remaining")).toBe("1 left");
    expect(api.calls).toBe(1);
  });

  it("renders tags with the tag chip UI element", async () => {
    await settle();
    expect(text(app, "x-todo-item x-tag-chip .tag")).toBe("home");
  });

  it("adds a todo from the form, clears the draft and saves", async () => {
    await settle();
    const input = app.querySelector("x-todo-list input") as HTMLInputElement;
    const button = app.querySelector("x-todo-list form button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    input.value = "Ship it";
    input.dispatchEvent(new Event("input"));
    await flush();
    expect(button.disabled).toBe(false);
    app.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(titles()).toEqual(["Buy milk", "Write docs", "Ship it"]);
    expect(input.value).toBe("");
    expect(text(app, ".remaining")).toBe("2 left");
    expect(api.saved.at(-1)?.map((t) => t.title)).toEqual(["Buy milk", "Write docs", "Ship it"]);
    expect(document.activeElement).toBe(input);
  });

  it("toggles a todo", async () => {
    await settle();
    const box = app.querySelector("x-todo-item input[type=checkbox]") as HTMLInputElement;
    box.click();
    await flush();
    expect(app.querySelector("x-todo-item label")!.classList.contains("done")).toBe(true);
    expect(text(app, ".remaining")).toBe("0 left");
  });

  it("keeps the rows when the editor opens", async () => {
    await settle();
    const second = app.querySelectorAll("x-todo-item")[1];
    (app.querySelector("x-todo-item .edit") as HTMLButtonElement).click();
    await flush();
    expect(app.querySelector("x-todo-editor")).not.toBeNull();
    expect(app.querySelectorAll("x-todo-item")[1]).toBe(second);
  });

  it("opens the editor with its own container, renames and closes it", async () => {
    await settle();
    (app.querySelectorAll("x-todo-item .edit")[1] as HTMLButtonElement).click();
    await flush();
    const editor = app.querySelector("x-todo-editor")!;
    // The editor's services load as a module, which a browser fetches.
    await vi.waitFor(() => expect(editor.querySelector("form")).not.toBeNull());
    expect(editor.querySelector("form")!.dataset.id).toBe("2");
    const field = editor.querySelector("x-todo-title-field input") as HTMLInputElement;
    expect(field.value).toBe("Write docs");
    field.value = "Write better docs";
    field.dispatchEvent(new Event("input"));
    expect(titles()[1]).toBe("Write docs"); // not saved yet
    editor.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle();
    expect(app.querySelector("x-todo-editor")).toBeNull();
    expect(titles()[1]).toBe("Write better docs");
  });

  it("gives a new editor a fresh EditedTodo", async () => {
    await settle();
    (app.querySelectorAll("x-todo-item .edit")[0] as HTMLButtonElement).click();
    await flush();
    const field = app.querySelector("x-todo-title-field input") as HTMLInputElement;
    field.value = "draft that is thrown away";
    field.dispatchEvent(new Event("input"));
    (app.querySelector("x-todo-editor .cancel") as HTMLButtonElement).click();
    await settle();
    (app.querySelectorAll("x-todo-item .edit")[0] as HTMLButtonElement).click();
    await flush();
    expect((app.querySelector("x-todo-title-field input") as HTMLInputElement).value).toBe("Buy milk");
  });
});
