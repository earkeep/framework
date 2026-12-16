import { describe, expect, it, vi } from "vitest";
import { html, spread, type Template, flush } from "@earkeep/framework";
import { SpreadState } from "../../../src/spread.ts";

import { TemplateHost } from "../src/templates/template_host";
import { SpreadRow, type SpreadRowProps } from "../src/spread/spread_row";
import { TagChip } from "../src/ui/tag_chip";
import { mount, render, settle } from "./helpers";

void TemplateHost;
void SpreadRow;
void TagChip;

/** Render a template that reads from `state`; mutating `state` re-renders. */
function show<S extends object>(state: S, template: (s: S) => Template) {
  const vm = Object.assign(state, { render: (): Template => template(vm) });
  const el = render(TemplateHost, vm);
  return { el, vm };
}

describe("a spread in a tag", () => {
  it("writes each attribute, a bare one for true, none for false, null or undefined (TPL-22)", () => {
    const { el } = show(
      {},
      () => html`<li ${spread({ "data-act": "open", "data-id": 3, hidden: true, disabled: false, title: null, lang: undefined })}></li>`,
    );
    const li = el.querySelector("li")!;
    expect(li.getAttribute("data-act")).toBe("open");
    expect(li.getAttribute("data-id")).toBe("3");
    expect(li.getAttribute("hidden")).toBe("");
    for (const name of ["disabled", "title", "lang"]) expect(li.hasAttribute(name)).toBe(false);
  });

  it("takes off what the last record named and this one does not, and leaves other attributes alone (TPL-24)", async () => {
    const { el, vm } = show(
      { attrs: { "data-act": "open", "data-id": "1", hidden: true } as Record<string, unknown> },
      (s) => html`<li class="row" ${spread(s.attrs)}></li>`,
    );
    const li = el.querySelector("li")!;
    expect(li.getAttribute("data-id")).toBe("1");
    vm.attrs = { "data-act": "close" };
    await flush();
    expect(li.getAttribute("data-act")).toBe("close");
    expect(li.hasAttribute("data-id")).toBe(false);
    expect(li.hasAttribute("hidden")).toBe(false);
    expect(li.getAttribute("class")).toBe("row");
    vm.attrs = { "data-act": null };
    await flush();
    expect(li.hasAttribute("data-act")).toBe(false);
  });

  it("takes a record as it is, and nothing, null or a non-record as no attributes (TPL-22)", () => {
    const { el } = show(
      {},
      () => html`<a ${{ "data-a": 1 }}></a><b ${null}></b><i ${undefined}></i><u ${false}></u><s ${spread(null)}></s><p ${"text"}></p>`,
    );
    expect(el.querySelector("a")!.getAttribute("data-a")).toBe("1");
    for (const tag of ["b", "i", "u", "s", "p"]) expect(el.querySelector(tag)!.attributes.length).toBe(0);
  });

  it("maps class and style as a binding does", async () => {
    const { el, vm } = show(
      { on: true },
      (s) => html`<li ${spread({ class: ["a", { b: s.on }], style: { fontSize: "12px", color: null } })}></li>
        <i ${spread({ class: [false], style: "color: red" })}></i>`,
    );
    const li = el.querySelector("li")!;
    expect(li.getAttribute("class")).toBe("a b");
    expect(li.getAttribute("style")).toBe("font-size:12px");
    expect(el.querySelector("i")!.hasAttribute("class")).toBe(false);
    expect(el.querySelector("i")!.getAttribute("style")).toBe("color: red");
    vm.on = false;
    await flush();
    expect(li.getAttribute("class")).toBe("a");
  });

  it("sets a property for a key with a dot, a boolean attribute for a question mark, and takes them off", async () => {
    const { el, vm } = show(
      { on: true },
      (s) => html`<input ${spread(s.on ? { ".value": "typed", ".foo": "t", "?hidden": true } : { "?hidden": false })}>`,
    );
    const input = el.querySelector("input")!;
    expect(input.value).toBe("typed");
    expect((input as unknown as { foo?: string }).foo).toBe("t");
    expect(input.hasAttribute("hidden")).toBe(true);
    input.value = "changed by the user";
    vm.on = false;
    await flush();
    expect((input as unknown as { foo?: string }).foo).toBeUndefined();
    expect(input.hasAttribute("hidden")).toBe(false);
    vm.on = true;
    await flush();
    expect(input.value).toBe("typed");
    expect(input.hasAttribute("hidden")).toBe(true);
  });

  it("sets an object or a function as a property, not as an attribute", async () => {
    const items = [1, 2];
    const { el, vm } = show({ on: true }, (s) => html`<p ${spread(s.on ? { items, handler: items.map } : {})}></p>`);
    const p = el.querySelector("p") as HTMLElement & { items?: number[]; handler?: unknown };
    expect(p.items).toBe(items);
    expect(p.hasAttribute("items")).toBe(false);
    vm.on = false;
    await flush();
    expect(p.items).toBeUndefined();
    expect(p.handler).toBeUndefined();
  });

  it("does not write the same value again", async () => {
    const { el, vm } = show(
      { n: 0 },
      (s) => html`<p ${spread({ "data-k": "same", ".foo": "same", ".value": "same", "?on": true, n: s.n })}></p>`,
    );
    const p = el.querySelector("p")!;
    const set = vi.spyOn(p, "setAttribute");
    const toggle = vi.spyOn(p, "toggleAttribute");
    vm.n = 1;
    await flush();
    expect(set.mock.calls.map((c) => c[0])).toEqual(["n"]);
    expect(toggle).not.toHaveBeenCalled();
  });
});

describe("listeners in a spread", () => {
  it("calls an @event function with the component as this, and draws what it changed", async () => {
    const seen: unknown[] = [];
    const { el, vm } = show({ n: 0 }, function (s) {
      return html`<button ${spread({
        "@click": function (this: unknown) {
          seen.push(this);
          s.n++;
        },
      })}>${s.n}</button>`;
    });
    el.querySelector("button")!.click();
    expect(seen).toEqual([el]);
    expect(el.querySelector("button")!.textContent).toBe("1");
    expect(vm.n).toBe(1);
  });

  it("uses the newest handler without adding a listener, takes it off with the key, and ignores values that are not handlers", async () => {
    const calls: string[] = [];
    const { el, vm } = show(
      { mode: "a" },
      (s) =>
        html`<button ${spread(s.mode === "none" ? {} : s.mode === "text" ? { "@click": "alert(1)" } : { "@click": () => calls.push(s.mode) })}></button>`,
    );
    const button = el.querySelector("button")!;
    const add = vi.spyOn(button, "addEventListener");
    button.click();
    vm.mode = "b";
    await flush();
    button.click();
    expect(calls).toEqual(["a", "b"]);
    expect(add).not.toHaveBeenCalled();
    vm.mode = "text";
    await flush();
    button.click();
    vm.mode = "none";
    await flush();
    button.click();
    expect(calls).toEqual(["a", "b"]);
  });

  it("calls the handleEvent of an object, and takes its listener off with the part", async () => {
    const heard: string[] = [];
    const listener = { handleEvent: (e: Event) => void heard.push(e.type) };
    const { el, vm } = show({ shown: true }, (s) => html`${s.shown ? html`<button ${spread({ "@click": listener })}></button>` : null}`);
    const button = el.querySelector("button")!;
    button.click();
    vm.shown = false;
    await flush();
    button.click();
    expect(heard).toEqual(["click"]);
  });
});

describe("a spread among other bindings", () => {
  const row = (props: Partial<SpreadRowProps> = {}) => {
    const el = mount<HTMLElement & SpreadRowProps>("x-spread-row", (e) =>
      Object.assign(e, { attrs: { title: "from the spread", lang: "fr", id: "a", class: ["spread"], "data-k": "v" }, ...props }),
    );
    return el.querySelectorAll("li");
  };

  it("lets later bindings and attributes in the tag win, and the spread win over earlier ones (TPL-23)", async () => {
    const [first] = row({ title: "bound" });
    expect(first.getAttribute("title")).toBe("bound");
    expect(first.getAttribute("lang")).toBe("en");
    expect(first.id).toBe("a");
    expect(first.getAttribute("data-k")).toBe("v");
    expect(first.getAttribute("class")).toBe("spread");
  });

  it("keeps a later binding when only the spread changes", async () => {
    const el = mount<HTMLElement & SpreadRowProps>("x-spread-row", (e) =>
      Object.assign(e, { attrs: { title: "one", id: "a" }, title: "bound" }),
    );
    await settle();
    el.attrs = { title: "two", id: "b" };
    await settle();
    const first = el.querySelector("li")!;
    expect(first.getAttribute("title")).toBe("bound");
    expect(first.id).toBe("b");
  });

  it("takes an object without the helper", () => {
    const [, second] = row({ plain: { "data-x": "1", class: "later", "data-before": "2", style: { fontSize: "12px" } } });
    expect(second.getAttribute("data-x")).toBe("1");
    expect(second.getAttribute("data-before")).toBe("2");
    expect(second.getAttribute("class")).toBe("later");
    expect(second.getAttribute("style")).toBe("font-size:12px");
  });
});

describe("a spread on a component", () => {
  it("sets the props it declares as props, other primitive values as attributes, and takes both off", async () => {
    const { el, vm } = show(
      { on: true },
      (s) => html`<x-tag-chip ${spread(s.on ? { label: "urgent", removable: true, "data-k": "v", class: ["a", "b"] } : {})}></x-tag-chip>`,
    );
    await settle();
    const chip = el.querySelector("x-tag-chip") as HTMLElement & { label?: string; removable?: boolean };
    expect(chip.label).toBe("urgent");
    expect(chip.removable).toBe(true);
    expect(chip.getAttribute("data-k")).toBe("v");
    expect(chip.getAttribute("class")).toBe("a b");
    expect(chip.querySelector(".tag")!.textContent).toContain("urgent");
    vm.on = false;
    await settle();
    expect(chip.label).toBeUndefined();
    expect(chip.removable).toBeUndefined();
    expect(chip.hasAttribute("data-k")).toBe(false);
    expect(chip.hasAttribute("class")).toBe(false);
  });
});

describe("a spread adopting a server's element (TPL-24)", () => {
  const state = (el: Element, later: string[] = []) => new SpreadState(el, new Set(later), null, () => null);
  const element = (tag: string, attributes: Record<string, string>) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
    return el;
  };

  it("lets go of what the server wrote that the template did not, but not of state or what another binding owns", () => {
    const el = element("p", { title: "s", "data-a": "1", value: "v", open: "", wake: "load", class: "k", id: "i", for: "f" });
    const spreading = state(el, ["ID"]);
    spreading.adopt(element("p", {}), new Set(["className", "htmlFor"]));
    spreading.set({});
    expect([...el.getAttributeNames()].sort()).toEqual(["class", "for", "id", "open", "value", "wake"]);
  });

  it("leaves a component's own attributes alone", () => {
    const el = element("x-spread-comp", { role: "button", title: "s" });
    const spreading = state(el);
    spreading.adopt(element("x-spread-comp", {}), new Set());
    spreading.set({});
    expect(el.getAttributeNames().sort()).toEqual(["role", "title"]);
  });
});
