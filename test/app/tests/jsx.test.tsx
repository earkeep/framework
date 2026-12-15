/** JSX as the second syntax for templates: the components in `src/jsx` are compiled by the plugin to the plan their
 * template-string twins have, and a JSX expression in this file (outside the scanned sources) is built by `jsx-runtime`. */
import { describe, expect, it } from "vitest";
import { type Template } from "@earkeep/framework";
import { provide, type ViewElementClass, flush } from "@earkeep/framework";
import { mock } from "@earkeep/framework/testing";
import { TodoItem } from "../src/todos/todo_item";
import { TodoList } from "../src/todos/todo_list";
import { jsxDEV } from "@earkeep/framework/jsx-dev-runtime";
import { TagChip } from "../src/ui/tag_chip";
import { RestButton } from "../src/spread/rest_button";
import { SpreadRow } from "../src/spread/spread_row";
import { JsxTodoItem } from "../src/jsx/jsx_todo_item";
import { JsxTodoList } from "../src/jsx/jsx_todo_list";
import { JsxTagChip } from "../src/jsx/jsx_tag_chip";
import { JsxRestButton } from "../src/jsx/jsx_rest_button";
import { JsxSpreadRow } from "../src/jsx/jsx_spread_row";
import { JsxFeatures } from "../src/jsx/jsx_features";
import { TemplateHost } from "../src/templates/template_host";
import { mount, render, settle, text } from "./helpers";

void [TodoItem, TodoList, TagChip, RestButton, SpreadRow, TemplateHost];
void [JsxTodoItem, JsxTodoList, JsxTagChip, JsxRestButton, JsxSpreadRow, JsxFeatures];

/** The markup of an element, without the whitespace between tags and with the JSX twins' tags named as the originals. */
const markup = (el: Element) =>
  el.innerHTML
    .replace(/<!--[[\]]-->/g, "")
    .replace(/x-jsx-/g, "x-")
    .replace(/>\s+/g, ">")
    .replace(/\s+</g, "<")
    .replace(/\s+/g, " ")
    .trim();

/** Render a template that reads from `state`; mutating `state` re-renders. */
function show<S extends object>(state: S, template: (s: S) => Template) {
  const vm = Object.assign(state, { render: (): Template => template(vm) });
  return { el: render(TemplateHost, vm), vm };
}

describe("a view written in JSX", () => {
  const todo = { id: "1", title: "Read", done: false };
  function item(view: typeof TodoItem | typeof JsxTodoItem) {
    const calls: unknown[] = [];
    const vm = {
      title: "Read",
      done: false,
      tags: ["a", "b"],
      toggle(this: unknown) {
        calls.push(["toggle", this === vm]);
      },
      edit() {
        calls.push("edit");
      },
    };
    return { el: render(view as never, vm, { todo }), vm, calls };
  }

  it("draws what its template-string twin draws", () => {
    const a = item(TodoItem);
    const b = item(JsxTodoItem);
    expect(markup(b.el)).toBe(markup(a.el));
    expect(b.el.querySelectorAll(".tag").length).toBe(2);
  });

  it("follows the ViewModel as the twin does, and calls its methods on it", async () => {
    const a = item(TodoItem);
    const b = item(JsxTodoItem);
    for (const { el, vm } of [a, b]) {
      vm.done = true;
      vm.tags = ["z"];
      await flush();
      expect(el.querySelector("label")!.className).toBe("done");
      expect((el.querySelector("input") as HTMLInputElement).checked).toBe(true);
      el.querySelector("input")!.dispatchEvent(new Event("change", { bubbles: true }));
      (el.querySelector(".edit") as HTMLElement).click();
    }
    expect(markup(b.el)).toBe(markup(a.el));
    expect(b.calls).toEqual([["toggle", true], "edit"]);
    expect(a.calls).toEqual(b.calls);
  });

  function list(view: typeof TodoList | typeof JsxTodoList, itemView: typeof TodoItem | typeof JsxTodoItem) {
    const log: string[] = [];
    const vm = {
      items: [
        { id: "1", title: "One", done: false },
        { id: "2", title: "Two", done: true },
      ],
      remaining: 1,
      loading: false,
      draft: "",
      add() {
        log.push(`add ${this.draft}`);
        this.draft = "";
      },
    };
    // The items each list draws are views too: they get a ViewModel from the host.
    const host = document.createElement("div");
    document.body.append(host);
    provide(host, view as unknown as ViewElementClass<typeof vm, object>, mock(vm));
    provide(host, itemView as ViewElementClass<object, object>, mock({ title: "i", done: false, tags: [], toggle() {}, edit() {} }));
    const el = document.createElement((view as unknown as { tag: string }).tag);
    host.append(el);
    return { el, vm, log };
  }

  it("keeps its refs, live properties, boolean attributes and handlers working", async () => {
    for (const [view, itemView] of [
      [TodoList, TodoItem],
      [JsxTodoList, JsxTodoItem],
    ] as const) {
      const { el, vm, log } = list(view, itemView);
      const input = () => el.querySelector("form input") as HTMLInputElement;
      const add = () => el.querySelector("form button") as HTMLButtonElement;
      await settle();
      expect(add().disabled).toBe(true);
      input().value = "milk";
      input().dispatchEvent(new Event("input", { bubbles: true }));
      await flush();
      expect(vm.draft).toBe("milk");
      expect(add().disabled).toBe(false);
      el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
      expect(log).toEqual(["add milk"]);
      expect(document.activeElement === input() || input().value === "").toBe(true);
      expect(el.querySelectorAll("li").length).toBe(2);
      vm.loading = true;
      await flush();
      expect(text(el, ".loading")).toBe("Loading…");
    }
  });

  it("draws the same list and updates it in place", async () => {
    const a = list(TodoList, TodoItem);
    const b = list(JsxTodoList, JsxTodoItem);
    await settle();
    expect(markup(b.el)).toBe(markup(a.el));
    const first = b.el.querySelector("li");
    for (const { vm } of [a, b]) vm.items = [...vm.items, { id: "3", title: "Three", done: false }];
    await flush();
    expect(b.el.querySelector("li")).toBe(first);
    expect(b.el.querySelectorAll("li").length).toBe(3);
    expect(markup(b.el)).toBe(markup(a.el));
  });

  it("forwards rest props with a spread, as the twin does", async () => {
    const make = (tag: string) =>
      mount(tag, (el) => {
        Object.assign(el, { label: "Go" });
        el.setAttribute("data-id", "7");
        el.setAttribute("aria-label", "go");
        (el as HTMLElement & { title: string }).title = "tip";
      });
    const a = make("x-rest-button");
    const b = make("x-jsx-rest-button");
    await settle();
    expect(markup(b)).toBe(markup(a).replace(/x-/g, "x-"));
    expect(b.querySelector("button")!.getAttribute("data-id")).toBe("7");
    expect(b.querySelector("button")!.className).toBe("inner");
  });

  it("applies a spread in the middle of a tag in the order JSX does", async () => {
    const make = (tag: string, props: object) => mount(tag, (el) => Object.assign(el, props));
    const props = {
      attrs: { class: "spread", title: "spread", lang: "fr", "data-a": 1 },
      title: "own",
      plain: { "data-before": "2", id: "p" },
    };
    const a = make("x-spread-row", props);
    const b = make("x-jsx-spread-row", props);
    await settle();
    expect(markup(b)).toBe(markup(a));
    const li = b.querySelector("li")!;
    expect(li.getAttribute("title")).toBe("own");
    expect(li.getAttribute("lang")).toBe("en");
    expect(li.className).toBe("spread");
    expect(b.querySelectorAll("li")[1].getAttribute("data-before")).toBe("2");
  });

  it("draws a conditional child and a component tag with its typed prop", async () => {
    const chip = mount("x-jsx-tag-chip", (el) => Object.assign(el, { label: "L", removable: true }));
    await settle();
    expect(markup(chip)).toBe('<span class="tag">L<button>×</button></span>');
  });
});

describe("every piece of the syntax", () => {
  async function features(props: object = {}) {
    const el = document.createElement("x-jsx-features") as HTMLElement & { log: string[]; seen: string | null };
    Object.assign(el, props);
    el.innerHTML = '<b slot="extra">S</b>';
    document.body.append(el);
    await settle();
    return el;
  }

  it("writes attributes, entities, class arrays and style objects", async () => {
    const el = await features({ width: 12, on: true });
    const root = el.querySelector("#root") as HTMLElement;
    expect(root.className).toBe("box on wide");
    expect(root.getAttribute("style")).toBe("width:12px;background-color:red");
    const p = el.querySelector("p")!;
    expect(p.title).toBe("a & b");
    expect(p.getAttribute("data-x")).toBe("1");
    expect(p.getAttribute("aria-label")).toBe("a");
    expect(p.textContent).toBe("Text & entities, a and 12");
    expect(el.querySelector("small")!.textContent).toBe("first line second line");
  });

  it("writes a plain name as an attribute, and sets a property or a boolean attribute where prop: and bool: say so", async () => {
    const data = { n: 1 };
    const el = await features({ on: true, data });
    const input = el.querySelector("input") as HTMLInputElement & { foo?: unknown };
    expect(input.value).toBe("x");
    expect(input.getAttribute("value")).toBe("x");
    expect(input.disabled).toBe(true);
    expect(input.hasAttribute("readonly")).toBe(true);
    expect(input.getAttribute("data-kind")).toBe("text");
    expect(input.foo).toEqual(data);
    expect(input.hasAttribute("inert")).toBe(true);
    const off = await features({ on: false });
    const plain = off.querySelectorAll("input")[0];
    expect(plain.disabled).toBe(false);
    expect(plain.hasAttribute("inert")).toBe(false);
  });

  it("listens with on:name and document:name, a method being called on its object", async () => {
    const el = await features();
    (el.querySelector("button") as HTMLElement).click();
    expect(el.log).toEqual(["save click true"]);
    el.querySelector("button")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown"));
    el.querySelector("input")!.dispatchEvent(new CustomEvent("my-event"));
    expect(el.log).toEqual(["save click true", "dbl", "key", "custom"]);
  });

  it("draws arrays of component tags, lower-case element tags, choose, svg, slots, refs and nested JSX", async () => {
    const el = await features({ items: ["p", "q"], mode: "b", on: true, width: 20 });
    expect(el.querySelectorAll("section x-jsx-tag-chip").length).toBe(2);
    expect(text(el.querySelector("section"))).toBe("pq");
    const lower = el.querySelector("x-jsx-tag-chip[label=lower]")!;
    expect(lower.querySelector("button")).not.toBeNull();
    expect(text(el, "ul")).toBe("mode b");
    expect(el.querySelector("ul b")!.textContent).toBe("b");
    const circle = el.querySelector("svg circle")!;
    expect(circle.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(circle.getAttribute("r")).toBe("4");
    expect(el.querySelector("svg")!.getAttribute("viewBox")).toBe("0 0 10 10");
    expect(el.querySelector("slot")).toBeNull();
    expect(el.querySelector("b[slot=extra]")!.textContent).toBe("S");
    expect(el.seen).toBe("canvas");
    expect(text(el, "em")).toBe("on");
    expect(text(el, "i")).toBe("yes");
    const other = await features({ mode: "c" });
    expect(text(other, "ul")).toBe("other");
  });

  it("updates in place when what a part read changes", async () => {
    const el = await features({ width: 10 });
    const p = el.querySelector("p")!;
    (el as unknown as { width: number }).width = 30;
    await flush();
    expect(el.querySelector("p")).toBe(p);
    expect(p.textContent).toBe("Text & entities, a and 30");
    expect((el.querySelector("#root") as HTMLElement).style.width).toBe("30px");
  });
});

describe("JSX the plugin did not compile (jsx-runtime)", () => {
  it("builds the same template from the calls the compiler makes, and draws it again when what it read changes (TPL-19)", async () => {
    const { el, vm } = show({ n: 1, on: false, label: "x" }, (s) => (
      <div class={["a", s.on && "b"]} style={{ width: `${s.n}px` }} data-n={s.n}>
        <input prop:value={s.label} bool:disabled={s.on} on:input={() => (s.n += 1)} />
        Count: {s.n} <b>bold</b>
        {[<i>1</i>, <i>2</i>]}
      </div>
    ));
    const div = el.querySelector("div")!;
    expect(div.className).toBe("a");
    expect(div.getAttribute("style")).toBe("width:1px");
    expect(div.getAttribute("data-n")).toBe("1");
    expect((div.querySelector("input") as HTMLInputElement).value).toBe("x");
    expect(text(div)).toContain("Count: 1 bold12");
    div.querySelector("input")!.dispatchEvent(new Event("input", { bubbles: true }));
    vm.on = true;
    await flush();
    expect(div.className).toBe("a b");
    expect(div.getAttribute("data-n")).toBe("2");
    expect((div.querySelector("input") as HTMLInputElement).disabled).toBe(true);
  });

  it("takes a spread flattened into the props, its keys being attribute names and the prop: and bool: forms (TPL-19)", async () => {
    const { el, vm } = show({ attrs: { "data-x": "1", "prop:value": "a", "bool:disabled": true } as Record<string, unknown> }, (s) => (
      <input {...s.attrs} />
    ));
    const input = () => el.querySelector("input") as HTMLInputElement;
    expect([input().getAttribute("data-x"), input().value, input().disabled]).toEqual(["1", "a", true]);
    vm.attrs = { "data-y": "2", "prop:value": "b" };
    await flush();
    expect([input().getAttribute("data-y"), input().value, input().disabled]).toEqual(["2", "b", false]);
  });

  it("takes a framework element's class as a tag, routing its declared props, and a fragment", async () => {
    const { el } = show({}, () => (
      <>
        <JsxTagChip label="chip" removable />
        <br />
        <p>{null}</p>
      </>
    ));
    await settle();
    expect(text(el.querySelector("x-jsx-tag-chip"))).toBe("chip×");
    expect(el.querySelector("br")).not.toBeNull();
  });

  it("is the same through the development runtime", () => {
    const { el } = show({}, () => jsxDEV("p", { children: [jsxDEV("b", { children: "x" }, undefined, false), "y"] }, undefined, true));
    expect(text(el, "p")).toBe("xy");
    expect(el.querySelector("b")).not.toBeNull();
  });

  it("is an error for a tag that is no element, and for children of a void element", () => {
    const NotElement = class extends HTMLElement {} as unknown as typeof JsxTagChip;
    expect(() => <NotElement label="x" />).toThrow(/not an element/);
    expect(() => <hr>child</hr>).toThrow(/void element/);
    // @ts-expect-error onClick is on:click
    expect(() => <button onClick={() => 1} />).toThrow(/an event is written on:click/);
    expect(() => <input prop:x={1} {...{ "bogus:x": 1 }} />).toThrow(/none of on:/);
  });
});
