import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { isServerRender, provide } from "@earkeep/framework";
import { UIElement } from "../../../src/element.ts";
import { html } from "../../../src/template.ts";
import { reactive } from "../../../src/reactivity.ts";
import { configureResume } from "../../../src/resume/client.ts";
import { hello, panel, tables } from "./resume_pages.ts";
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
  it("announces every container start as a pending task that completes once the starts have finished", async () => {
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

describe("hydrating a resumed host", () => {
  class EkHello extends UIElement {
    render() {
      return html`<p>${name.value}</p>`;
    }
  }
  class EkPanel extends UIElement {
    render() {
      return html`<section>${open.value ? html`<div class="panel">Hi</div>` : null}</section>`;
    }
  }
  const name = reactive({ value: "Ada" });
  const open = reactive({ value: true });
  beforeAll(() => {
    configureResume({ tables });
    customElements.define("ek-hello", EkHello);
    customElements.define("ek-panel", EkPanel);
  });
  afterEach(() => {
    name.value = "Ada";
    open.value = true;
  });

  /** The server's page, parsed but not yet in the document. */
  function served(markup: string) {
    const box = document.createElement("div");
    box.innerHTML = markup;
    return box;
  }

  it("adopts the server's nodes by the host's record instead of creating new ones, and is live afterwards (SSR-28)", async () => {
    const box = served(hello());
    const p = box.querySelector("p")!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    document.body.append(box);
    await settle();
    expect(box.querySelector("p")).toBe(p);
    expect(warn).not.toHaveBeenCalled();
    name.value = "Linus";
    await settle();
    expect(box.querySelector("p")).toBe(p);
    expect(p.textContent).toBe("Linus");
    warn.mockRestore();
    box.remove();
  });

  it("reports a hydration mismatch in development and renders what the client draws (SSR-8)", async () => {
    open.value = false;
    const box = served(panel(true));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    document.body.append(box);
    await settle();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/hydration mismatch in <ek-panel>/i), expect.anything());
    expect(box.querySelector("div")).toBeNull();
    warn.mockRestore();
    box.remove();
  });
});
