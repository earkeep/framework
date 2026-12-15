/**
 * Black-box tests for spec rules of elements, templates and views that no other test asserts: each renders a real
 * element and reads the DOM it leaves. The rule's ID is in the title, which is what ties the test to the spec.
 */
import { describe, it, expect, vi } from "vitest";
import { html, flush, provide, type Template } from "@earkeep/framework";
import { InjectEvent } from "@earkeep/framework/di";
import { SlotCard } from "../src/slots/slot_card";
import { TemplateHost } from "../src/templates/template_host";
import { FakeTodoApi } from "../src/todos/testing/fake_todo_api";
import type { TodoApi } from "../src/todos/todo_model";
import { mount, mountRoot, render, settle } from "./helpers";

void SlotCard;

/** Ask the container above `from` for the instance a token names, as a view does. */
function inject<T extends object>(from: HTMLElement, token: string): T | undefined {
  const event = new InjectEvent<T>(token as never, from);
  from.dispatchEvent(event);
  return event.instance;
}

/** Render a template that reads from `state`. */
function show<S extends object>(state: S, template: (s: S) => Template) {
  const vm = Object.assign(state, { render: (): Template => template(vm) });
  return { el: render(TemplateHost, vm), vm };
}

describe("slots", () => {
  it("SL-3: a drawn slot leaves no element, only its content between two comment markers", async () => {
    const el = mount("x-slot-card", (e) => {
      e.innerHTML = `<p class="given">World</p>`;
    });
    await settle();
    const body = el.querySelector(".body")!;
    const kinds = [...body.childNodes].map((n) => n.nodeType);
    expect(kinds).toEqual([Node.COMMENT_NODE, Node.ELEMENT_NODE, Node.COMMENT_NODE]);
    expect(body.querySelectorAll(":scope > p")).toHaveLength(1);
    expect(el.querySelector("slot")).toBeNull();

    // The fallback is held the same way.
    const empty = mount("x-slot-card");
    await settle();
    const fallback = empty.querySelector(".body")!;
    expect([...fallback.childNodes].map((n) => n.nodeType)).toEqual([Node.COMMENT_NODE, Node.ELEMENT_NODE, Node.COMMENT_NODE]);
    expect(fallback.querySelector(":scope > p.empty")?.textContent).toBe("Nothing here");
    expect(empty.querySelector("slot")).toBeNull();
  });
});

describe("an element without a slot", () => {
  it("SL-7: leaves the children it was given as they are, after its rendered content", async () => {
    const chip = mount("x-tag-chip", (e) => {
      e.setAttribute("label", "urgent");
      e.innerHTML = `<i class="given">kept</i>text`;
    });
    await settle();
    expect(chip.querySelector(".tag")?.textContent?.trim()).toBe("urgent");
    const given = chip.querySelector("i.given")!;
    expect(given.textContent).toBe("kept");
    expect(given.parentElement).toBe(chip);
    expect(chip.firstElementChild?.className).toContain("tag");
    expect(chip.lastChild?.textContent).toBe("text");
    expect(chip.lastElementChild).toBe(given);
  });
});

describe("view elements in a list", () => {
  it("VW-9: a row keeps its element and its ViewModel when the list is reordered, and a removed row drops it", async () => {
    const host = mount("div");
    provide<TodoApi>(
      host,
      new FakeTodoApi([
        { id: "1", title: "One", done: false },
        { id: "2", title: "Two", done: false },
        { id: "3", title: "Three", done: false },
      ]),
    );
    const app = mount("x-todo-app", undefined, host);
    const rows = () => [...app.querySelectorAll<HTMLElement>("x-todo-item")];
    // The first overlay of a view loads its services as a module, which can take a while.
    await vi.waitFor(() => expect(rows()).toHaveLength(3), { timeout: 20_000 });
    await settle();
    const itemToken = "@earkeep/framework/test/app/src/todos/todo_item#TodoItemViewModel";
    const vmOf = (row: HTMLElement) => inject<{ title: string }>(row, itemToken)!;

    const before = rows();
    const models = before.map(vmOf);
    expect(models.map((m) => m.title)).toEqual(["One", "Two", "Three"]);
    expect(new Set(models).size).toBe(3);

    // Reorder the model's list: the same elements, in the new order, with the ViewModels they had.
    const todos = inject<{ items: { id: string }[] }>(app, "@earkeep/framework/test/app/src/todos/todo_model#TodoModel")!;
    todos.items.reverse();
    await settle();
    const after = rows();
    for (const [i, from] of [2, 1, 0].entries()) {
      expect(after[i]).toBe(before[from]);
      expect(vmOf(after[i])).toBe(models[from]);
    }

    // Remove one row and bring the same todo back: a new row with a new ViewModel, not the old one.
    const [removed] = todos.items.splice(0, 1);
    await settle();
    expect(rows()).toHaveLength(2);
    expect(before[2].isConnected).toBe(false);
    todos.items.push(removed);
    await settle();
    const again = rows().at(-1)!;
    expect(again).not.toBe(before[2]);
    expect(vmOf(again)).not.toBe(models[2]);
  });
});

describe("whitespace in templates", () => {
  it("TPL-5: leaves out whitespace at the ends and between rows, cells and options, and keeps it between inline elements", () => {
    const { el } = show(
      {},
      () => html`
        <table>
          <tbody>
            <tr>
              <td>${"a"}</td>
              <td>${"b"}</td>
            </tr>
          </tbody>
        </table>
        <select>
          <option>x</option>
          <option>y</option>
        </select>
        <p><b>one</b> <i>two</i></p>
      `,
    );
    const names = (node: Element) => [...node.childNodes].map((n) => n.nodeName);
    expect(names(el.querySelector("tbody")!)).toEqual(["TR"]);
    expect(names(el.querySelector("tr")!)).toEqual(["TD", "TD"]);
    expect(names(el.querySelector("select")!)).toEqual(["OPTION", "OPTION"]);
    expect(el.querySelector("p")!.textContent).toBe("one two");
    // No text node made of indentation sits at the template's start.
    const top = [...el.childNodes].filter((n) => n.nodeType !== Node.COMMENT_NODE);
    expect(top[0].nodeName).toBe("TABLE");
    expect(top.at(-1)!.nodeName).toBe("P");
  });
});

describe("names of bindings", () => {
  it("TPL-25: a name that starts with on and has no sigil is an attribute of that name", async () => {
    const { el, vm } = show({ code: "go()" }, (s) => html`<button onclick=${s.code}>x</button>`);
    const button = el.querySelector("button")!;
    expect(button.getAttribute("onclick")).toBe("go()");
    vm.code = "stop()";
    await flush();
    expect(button.getAttribute("onclick")).toBe("stop()");
  });
});

describe("tag names", () => {
  it("EL-6: a trailing View or Element is left out of the tag", async () => {
    // ShelfView is <x-shelf>, StampElement is <x-stamp>; neither keeps the suffix.
    expect(customElements.get("x-shelf")).toBeDefined();
    expect(customElements.get("x-shelf-view")).toBeUndefined();
    expect(customElements.get("x-stamp")).toBeDefined();
    expect(customElements.get("x-stamp-element")).toBeUndefined();
    // A multi-word name keeps its kebab case, and only the end is cut: ShelfRowView is <x-shelf-row>.
    expect(customElements.get("x-shelf-row")).toBeDefined();
    expect(customElements.get("x-shelf-row-view")).toBeUndefined();
    const stamp = mount("x-stamp");
    await settle();
    expect(stamp.querySelector("b.stamp")?.textContent).toBe("stamp");
    expect(stamp.localName).toBe("x-stamp");
  });
});

describe("injection", () => {
  it("DI-13: the nearest container answers an InjectEvent and stops it; one nobody answers goes on", () => {
    const token = "@earkeep/framework/test/app/src/components/counter_panel#CounterPanelViewModel";
    const outer = mountRoot();
    const inner = mountRoot(outer);
    const probe = mount("div", undefined, inner);
    const aboveInner: unknown[] = [];
    outer.addEventListener(InjectEvent.type, (e) => aboveInner.push((e as InjectEvent).instance));

    const near = new InjectEvent<object>(token as never, probe);
    probe.dispatchEvent(near);
    expect(near.instance).toBeDefined();
    // The outer container never heard it: the inner one stopped it.
    expect(aboveInner).toEqual([]);
    const far = new InjectEvent<object>(token as never, outer);
    outer.dispatchEvent(far);
    expect(far.instance).toBeDefined();
    expect(far.instance).not.toBe(near.instance);

    // A container that does not hold the token lets the event bubble on, to the document.
    const reached: Event[] = [];
    const onInject = (e: Event) => reached.push(e);
    document.addEventListener(InjectEvent.type, onInject);
    const unheld = new InjectEvent<object>("@earkeep/framework/test/app/src/nowhere#Nothing" as never, probe);
    probe.dispatchEvent(unheld);
    document.removeEventListener(InjectEvent.type, onInject);
    expect(reached).toEqual([unheld]);
    expect(unheld.instance).toBeUndefined();

    // The event is composed: a requester inside a shadow root is answered by a container outside it.
    const host = mount("div", undefined, inner);
    const inside = host.attachShadow({ mode: "open" }).appendChild(document.createElement("div"));
    const across = new InjectEvent<object>(token as never, inside);
    inside.dispatchEvent(across);
    expect(across.instance).toBe(near.instance);
  });
});

describe("JSX text", () => {
  it('TPL-5: JSX trims the lines of text, joins them by a space, keeps {" "} and entities, and escapes a string expression', async () => {
    const el = mount("x-jsx-text");
    await settle();
    expect(el.querySelector(".lines")!.textContent).toBe("first line second line");
    expect(el.querySelector(".space")!.textContent).toBe("one two");
    expect(el.querySelector(".entity")!.textContent).toBe("Fish & chips");
    expect(el.querySelector(".expression b")).toBeNull();
    expect(el.querySelector(".expression")!.textContent).toBe("<b>Ada</b>");
  });
});
