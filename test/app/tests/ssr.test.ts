import { describe, it, expect, vi } from "vitest";
import { isServerRender, provide } from "@earkeep/framework";
import type { TodoApi } from "../src/todos/todo_model";
import { FakeTodoApi } from "../src/todos/testing/fake_todo_api";
import { mount, settle, text } from "./helpers";

const todos = [
  { id: "1", title: "Buy milk", done: false },
  { id: "2", title: "Write docs", done: true },
];

function stateScript(state: unknown) {
  const script = document.createElement("script");
  script.type = "application/json";
  script.id = "earkeep-state";
  script.textContent = JSON.stringify(state);
  document.body.append(script);
}

/** Render the app as the server would, and return its HTML and the pending tasks it announced. */
async function serverRender() {
  document.documentElement.setAttribute("data-earkeep-render", "server");
  const tasks: Promise<void>[] = [];
  const onTask = (e: Event) => tasks.push((e as Event & { complete: Promise<void> }).complete);
  document.addEventListener("pending-task", onTask);
  const host = mount("div");
  provide<TodoApi>(host, new FakeTodoApi(todos));
  mount("x-todo-app", undefined, host);
  while (tasks.length === 0) await new Promise((r) => setTimeout(r, 0));
  await Promise.all(tasks);
  await settle();
  document.removeEventListener("pending-task", onTask);
  const html = host.innerHTML;
  const state = document.getElementById("earkeep-state")?.textContent ?? null;
  host.remove();
  document.getElementById("earkeep-state")?.remove();
  document.documentElement.removeAttribute("data-earkeep-render");
  await settle();
  return { html, state, tasks };
}

describe("isServerRender", () => {
  it("is false in the browser and true while the renderer renders the page", () => {
    expect(isServerRender()).toBe(false);
    document.documentElement.setAttribute("data-earkeep-render", "server");
    expect(isServerRender()).toBe(true);
  });
});

describe("knowing when the page is done", () => {
  it("announces every container start as a pending task that completes once the starts have finished (SSR-4)", async () => {
    const { tasks, html } = await serverRender();
    expect(tasks.length).toBeGreaterThan(0);
    const markup = html.replace(/<!--.*?-->/g, "");
    expect(markup).toContain("Buy milk");
    expect(markup).toContain("1 left");
  });
});

describe("handing state to the browser", () => {
  it("writes the state of every Snapshot model into the page after a server render (SSR-5)", async () => {
    const { state } = await serverRender();
    expect(JSON.parse(state!)).toEqual({ "x-todo-app[0]::@earkeep/framework/test/app/src/todos/todo_model#TodoModel": { items: todos } });
  });

  it("restores the state before start(), so the data is not fetched again (SSR-6)", async () => {
    stateScript({ "x-todo-app[0]::@earkeep/framework/test/app/src/todos/todo_model#TodoModel": { items: todos } });
    const fake = new FakeTodoApi([]);
    const host = mount("div");
    provide<TodoApi>(host, fake);
    const app = mount("x-todo-app", undefined, host);
    expect([...app.querySelectorAll("x-todo-item .title")].map((t) => t.textContent)).toEqual(["Buy milk", "Write docs"]);
    await settle();
    expect(fake.calls).toBe(0);
    expect(text(app, ".remaining")).toBe("1 left");
  });
});

describe("hydration", () => {
  it("adopts server-rendered children instead of creating new nodes (SSR-7)", async () => {
    const { html, state } = await serverRender();
    stateScript(JSON.parse(state!));
    const holder = document.createElement("div");
    provide<TodoApi>(holder, new FakeTodoApi(todos));
    holder.innerHTML = html;
    const heading = holder.querySelector("h1")!;
    const firstTitle = holder.querySelector("x-todo-item .title")!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    document.body.append(holder);
    await settle();
    expect(holder.querySelector("h1")).toBe(heading);
    expect(holder.querySelector("x-todo-item .title")).toBe(firstTitle);
    expect(holder.querySelectorAll("x-todo-item")).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();

    // and it is live afterwards
    (holder.querySelector("x-todo-item input[type=checkbox]") as HTMLInputElement).click();
    await settle();
    expect(text(holder, ".remaining")).toBe("0 left");
    warn.mockRestore();
  });

  it("reports a hydration mismatch in development and renders the right markup (SSR-8)", async () => {
    const { html, state } = await serverRender();
    stateScript(JSON.parse(state!));
    const holder = document.createElement("div");
    provide<TodoApi>(holder, new FakeTodoApi(todos));
    holder.innerHTML = html.replace("Buy milk", "Buy oat milk");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    document.body.append(holder);
    await settle();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/hydration mismatch/i), expect.anything());
    expect(text(holder, "x-todo-item .title")).toBe("Buy milk");
    warn.mockRestore();
  });
});
