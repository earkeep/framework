import { describe, expect, it } from "vitest";
import { UIElement, html, spread, type RestProps, type Template } from "@earkeep/framework";
import { flush } from "@earkeep/framework/testing";
import { SpreadState } from "../../../src/spread";
import { TemplateHost } from "../src/templates/template_host";
import { RestButton } from "../src/spread/rest_button";
import { FieldHolder } from "../src/spread/field_holder";
import { TagChip } from "../src/ui/tag_chip";
import { mount, render, settle } from "./helpers";

void TemplateHost;
void RestButton;
void FieldHolder;
void TagChip;

function show<S extends object>(state: S, template: (s: S) => Template) {
  const vm = Object.assign(state, { render: (): Template => template(vm) });
  return { el: render(TemplateHost, vm), vm };
}

describe("what a tag had before a spread wrote to it", () => {
  it("comes back when the spread's class and style go", async () => {
    const { el, vm } = show(
      { a: { class: ["b"], style: { color: "red" }, "data-x": 1 } as Record<string, unknown> },
      (s) => html`<li class="row" style="margin:0" ${spread(s.a)}></li>`,
    );
    const li = el.querySelector("li")!;
    expect(li.getAttribute("class")).toBe("b");
    expect(li.getAttribute("style")).toBe("color:red");
    vm.a = { "data-x": 1 };
    await flush();
    expect(li.getAttribute("class")).toBe("row");
    expect(li.getAttribute("style")).toBe("margin:0");
    vm.a = { class: ["again"] };
    await flush();
    expect(li.getAttribute("class")).toBe("again");
    vm.a = { class: [] };
    await flush();
    expect(li.getAttribute("class")).toBe("row");
  });

  it("comes back to a child that a component's rest props were handed to", async () => {
    const host = mount<HTMLElement>("x-rest-button", (e) => e.setAttribute("class", "wide"));
    await settle();
    const button = host.querySelector("button")!;
    expect(button.getAttribute("class")).toBe("wide");
    host.removeAttribute("class");
    await settle();
    expect(button.getAttribute("class")).toBe("inner");
  });

  it("leaves an attribute that was not there off", async () => {
    const { el, vm } = show({ a: { "data-x": 1 } as Record<string, unknown> }, (s) => html`<li ${spread(s.a)}></li>`);
    expect(el.querySelector("li")!.getAttribute("data-x")).toBe("1");
    vm.a = {};
    await flush();
    expect(el.querySelector("li")!.hasAttribute("data-x")).toBe(false);
  });
});

describe("a property a spread no longer sets", () => {
  it("goes back to what it was, not to the text undefined", async () => {
    const { el, vm } = show(
      { a: { ".title": "t", ".value": "v", ".lang": "fr", ".expando": 1 } as Record<string, unknown> },
      (s) => html`<input title="own" ${spread(s.a)} />`,
    );
    const input = el.querySelector("input") as HTMLInputElement & { expando?: unknown };
    expect(input.title).toBe("t");
    expect(input.value).toBe("v");
    expect(input.expando).toBe(1);
    vm.a = {};
    await flush();
    expect(input.title).toBe("own");
    expect(input.value).toBe("");
    expect(input.lang).toBe("");
    expect("expando" in input).toBe(false);
  });

  it("is undefined again on a component that declares it", async () => {
    const { el, vm } = show({ a: { ".label": "x" } as Record<string, unknown> }, (s) => html`<x-tag-chip ${spread(s.a)}></x-tag-chip>`);
    const chip = el.querySelector("x-tag-chip") as HTMLElement & { label?: string };
    await settle();
    expect(chip.label).toBe("x");
    vm.a = {};
    await settle();
    expect(chip.label).toBeUndefined();
  });
});

describe("a property set on a component with a public field", () => {
  const field = async (template: () => Template) => {
    const { el } = show({}, template);
    await settle();
    const chip = el.querySelector("x-field-holder") as HTMLElement & { foo: number };
    return { chip, rest: chip.querySelector(".rest")!.textContent };
  };

  it("assigns the field through .name=${v}", async () => {
    const { chip, rest } = await field(() => html`<x-field-holder .foo=${5}></x-field-holder>`);
    expect(chip.foo).toBe(5);
    expect(rest).toBe("");
  });

  it("assigns the field through a spread, and a name nobody has is a rest prop", async () => {
    const { chip, rest } = await field(() => html`<x-field-holder ${spread({ ".foo": 7, ".other": 1 })}></x-field-holder>`);
    expect(chip.foo).toBe(7);
    expect(rest).toBe("other");
  });
});

describe("rest props", () => {
  it("leave out an attribute named like an object prop, and the host's id", async () => {
    const el = mount<HTMLElement>("x-field-holder", (e) => {
      e.setAttribute("items", "x");
      e.setAttribute("id", "dup");
      e.setAttribute("data-k", "v");
    });
    await settle();
    expect(el.querySelector(".rest")!.textContent).toBe("data-k");
  });

  it("work for a class that has no meta", async () => {
    class Plain extends UIElement<object> {
      render(props: RestProps) {
        return html`<i>${Object.keys(props.rest).join(",")}</i>`;
      }
    }
    customElements.define("x-plain-no-meta", Plain);
    const { el } = show({}, () => html`<x-plain-no-meta ${spread({ a: "1", ".b": 2 })}></x-plain-no-meta>`);
    await settle();
    expect(el.querySelector("i")!.textContent).toBe("a,b");
  });

  it("keep one record across leaving the page and coming back", async () => {
    let seen: Record<string, unknown> | undefined;
    class Keeper extends UIElement<object> {
      render(props: RestProps) {
        seen ??= props.rest as Record<string, unknown>;
        return html`<i>${String(props.rest["data-a"])}</i>`;
      }
    }
    customElements.define("x-rest-keeper", Keeper);
    const el = mount<HTMLElement>("x-rest-keeper", (e) => e.setAttribute("data-a", "1"));
    await settle();
    const record = seen!;
    expect(record["data-a"]).toBe("1");
    const parent = el.parentElement!;
    el.remove();
    await settle();
    el.setAttribute("data-a", "2");
    parent.append(el);
    await settle();
    expect(record["data-a"]).toBe("2");
    expect(el.querySelector("i")!.textContent).toBe("2");
    el.setAttribute("data-a", "3");
    await settle();
    expect(record["data-a"]).toBe("3");
    expect(el.querySelector("i")!.textContent).toBe("3");
  });
});

describe("class and style values", () => {
  it("flatten an array in a style, and write a vendor prefix with its hyphen", () => {
    const { el } = show(
      {},
      () =>
        html`<p style=${["color:red;", { fontSize: "1px" }, [{ msTransform: "none", webkitMask: "x", MozAppearance: "none" }], null, false]}></p>`,
    );
    expect(el.querySelector("p")!.getAttribute("style")).toBe(
      "color:red;font-size:1px;-ms-transform:none;-webkit-mask:x;-moz-appearance:none",
    );
  });
});

describe("a spread with a name the DOM refuses", () => {
  it("throws before it has changed anything", async () => {
    const { el, vm } = show({ a: { "data-ok": "1" } as Record<string, unknown> }, (s) => html`<li ${spread(s.a)}></li>`);
    const li = el.querySelector("li")!;
    vm.a = { "data-ok": "2", "data-new": "x", "bad name": "2", ".title": "t", "@click": () => {} };
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => {
      errors.push(e.error ?? e.message);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    await flush().catch((e) => errors.push(e));
    window.removeEventListener("error", onError);
    expect(errors.length).toBeGreaterThan(0);
    expect(li.getAttribute("data-ok")).toBe("1");
    expect(li.hasAttribute("data-new")).toBe(false);
    expect(li.title).toBe("");
  });
});

describe("a listener in a spread and a binding for the same event", () => {
  it("both run", () => {
    const calls: string[] = [];
    const { el } = show(
      {},
      () => html`<button ${spread({ "@click": () => calls.push("spread") })} @click=${() => calls.push("binding")}></button>`,
    );
    el.querySelector("button")!.click();
    expect(calls.sort()).toEqual(["binding", "spread"]);
  });
});

describe("a spread on a DOM without createAttribute", () => {
  it("writes the attributes it is given", () => {
    const li = document.createElement("li");
    const stand = Object.create(li, { ownerDocument: { value: {} } }) as HTMLElement;
    stand.setAttribute = li.setAttribute.bind(li);
    stand.getAttribute = li.getAttribute.bind(li);
    new SpreadState(stand, new Set(), null).set({ "data-a": "1" });
    expect(li.getAttribute("data-a")).toBe("1");
  });
});

describe("a key that changes what it is between renders", () => {
  it("takes the old work off before the new, in either direction", async () => {
    const { el, vm } = show({ a: { "data-x": () => 0 } as Record<string, unknown> }, (s) => html`<div ${spread(s.a)}></div>`);
    const div = el.querySelector("div") as unknown as HTMLElement & Record<string, unknown>;
    expect(typeof div["data-x"]).toBe("function");
    vm.a = { "data-x": "a" };
    await flush();
    expect("data-x" in div).toBe(false);
    expect(div.getAttribute("data-x")).toBe("a");
    vm.a = { "data-x": {} };
    await flush();
    expect(div.hasAttribute("data-x")).toBe(false);
    expect(typeof div["data-x"]).toBe("object");
    vm.a = {};
    await flush();
    expect("data-x" in div).toBe(false);
    expect(div.hasAttribute("data-x")).toBe(false);
  });

  it("does not take a name for what another key of the record left", async () => {
    const { el, vm } = show({ a: { title: "x" } as Record<string, unknown> }, (s) => html`<p ${spread(s.a)}></p>`);
    const p = el.querySelector("p")!;
    vm.a = { ".title": "y" };
    await flush();
    expect(p.title).toBe("y");
    vm.a = {};
    await flush();
    expect(p.title).toBe("");
    expect(p.hasAttribute("title")).toBe(false);
  });

  it("keeps an attribute that another key of the record still holds", async () => {
    const { el, vm } = show({ a: { "?title": true, title: "t" } as Record<string, unknown> }, (s) => html`<p ${spread(s.a)}></p>`);
    const p = el.querySelector("p")!;
    vm.a = { title: "t" };
    await flush();
    expect(p.getAttribute("title")).toBe("t");
    vm.a = {};
    await flush();
    expect(p.hasAttribute("title")).toBe(false);
  });

  it("leaves a reflected property's attribute absent when it was, and a name only a property accepts is no error", async () => {
    const { el, vm } = show(
      { a: { ".lang": "cs", $x: () => 0, "1x": {} } as Record<string, unknown> },
      (s) => html`<p ${spread(s.a)}></p>`,
    );
    const p = el.querySelector("p")!;
    expect(p.getAttribute("lang")).toBe("cs");
    vm.a = {};
    await flush();
    expect(p.hasAttribute("lang")).toBe(false);
  });
});

describe("a field an element had before it was upgraded", () => {
  // happy-dom does not upgrade an element made before its definition.
  it.skipIf(navigator.userAgent.includes("HappyDOM"))("is assigned by a property binding, and the rest prop it was keeps up", async () => {
    const make = (tag: string, readsRest: boolean) => {
      const el = document.createElement(tag) as HTMLElement & { foo?: number };
      el.foo = 1;
      document.body.append(el);
      class Late extends UIElement<object> {
        foo = 0;
        render(props: RestProps) {
          return html`<i>${readsRest ? String(props.rest.foo) : "-"}</i>`;
        }
      }
      customElements.define(tag, Late);
      return el;
    };
    const set = (el: HTMLElement, v: unknown) =>
      (el as unknown as Record<symbol, (k: string, v: unknown) => boolean>)[Symbol.for("earkeep.restSet")].call(el, "foo", v);
    const reads = make("x-late-field", true);
    const quiet = make("x-late-quiet", false);
    await settle();
    expect(reads.querySelector("i")!.textContent).toBe("1");
    expect(set(reads, 5)).toBe(false);
    await settle();
    expect(reads.querySelector("i")!.textContent).toBe("5");
    expect(set(reads, undefined)).toBe(false);
    await settle();
    expect(reads.querySelector("i")!.textContent).toBe("undefined");
    expect(set(quiet, 7)).toBe(false);
  });
});
