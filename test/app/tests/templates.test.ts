import { describe, it, expect, vi } from "vitest";
import { html, css, repeat, choose, unsafeHTML, createRef, selector, flush, type Template } from "@earkeep/framework";

import { TemplateHost } from "../src/templates/template_host";
import { RenderedHost } from "../src/templates/rendered_host";
import { captureErrors, mount, render, settle, text } from "./helpers";
import { RefConnected, type RefConnectedProps } from "../src/templates/ref_connected";
import { SvgShapes, type SvgShapesProps } from "../src/templates/svg_shapes";
import { RefInRendered } from "../src/templates/ref_in_rendered";
import { RefParent } from "../src/templates/ref_parent";
void [RefInRendered, RefParent];
void SvgShapes;
void RefConnected;

/** Render a template that reads from `state`; mutating `state` re-renders. */
function show<S extends object>(state: S, template: (s: S) => Template) {
  const stats = { renders: 0 }; // plain and not observable, so counting does not re-render
  const vm = Object.assign(state, {
    render(this: S) {
      stats.renders++;
      return template(this);
    },
  });
  const el = render(TemplateHost, vm);
  return { el, vm, stats };
}

describe("text", () => {
  it("renders values as escaped text (TPL-1)", () => {
    const { el } = show({ value: "<b>bold</b> & co" }, (s) => html`<p>${s.value}</p>`);
    expect(el.querySelector("b")).toBeNull();
    expect(text(el, "p")).toBe("<b>bold</b> & co");
  });

  it("renders numbers, including 0, and strings next to static text", () => {
    const { el } = show({ n: 0, name: "Ada" }, (s) => html`<p>${s.n} items for ${s.name}!</p>`);
    expect(text(el, "p")).toBe("0 items for Ada!");
  });

  it("renders nothing for null, undefined and false (TPL-2)", () => {
    const { el } = show({}, () => html`<p>[${null}][${undefined}][${false}]</p>`);
    expect(text(el, "p")).toBe("[][][]");
  });

  it("updates text in place on change", async () => {
    const { el, vm } = show({ value: "a" }, (s) => html`<p>${s.value}</p>`);
    const p = el.querySelector("p")!;
    vm.value = "b";
    await flush();
    expect(el.querySelector("p")).toBe(p);
    expect(text(p)).toBe("b");
  });

  it("renders nested templates and arrays of templates", () => {
    const { el } = show(
      { items: ["x", "y"] },
      (s) => html`
      <section>${html`<h2>Title</h2>`}<ul>${s.items.map((i) => html`<li>${i}</li>`)}</ul></section>
    `,
    );
    expect(text(el, "h2")).toBe("Title");
    expect([...el.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["x", "y"]);
  });

  it("swaps one template for another (TPL-10)", async () => {
    const { el, vm } = show({ on: false }, (s) => (s.on ? html`<b>on</b>` : html`<i>off</i>`));
    expect(el.querySelector("i")).not.toBeNull();
    vm.on = true;
    await flush();
    expect(el.querySelector("i")).toBeNull();
    expect(text(el, "b")).toBe("on");
  });

  it("supports an early return of a different template from render (TPL-18)", async () => {
    const { el, vm } = show({ loading: true, n: 1 }, (s) => {
      if (s.loading) return html`<p class="loading">Loading…</p>`;
      return html`<p class="done">${s.n}</p>`;
    });
    expect(el.querySelector(".loading")).not.toBeNull();
    vm.loading = false;
    await flush();
    expect(text(el, ".done")).toBe("1");
  });

  it("keeps static markup with comments and attributes that contain >", () => {
    const { el } = show({ v: "1" }, (s) => html`<!-- a comment --><p title="a > b" data-x='${s.v}'>${s.v}</p>`);
    const p = el.querySelector("p")!;
    expect(p.getAttribute("title")).toBe("a > b");
    expect(p.getAttribute("data-x")).toBe("1");
  });
});

describe("attributes and properties", () => {
  it("sets, updates and removes an attribute (TPL-2)", async () => {
    const { el, vm } = show({ title: "a" as string | null }, (s) => html`<p title=${s.title}></p>`);
    const p = el.querySelector("p")!;
    expect(p.getAttribute("title")).toBe("a");
    vm.title = "b";
    await flush();
    expect(p.getAttribute("title")).toBe("b");
    vm.title = null;
    await flush();
    expect(p.hasAttribute("title")).toBe(false);
  });

  it("interpolates several values into one attribute", async () => {
    const { el, vm } = show({ a: "x", b: "y" }, (s) => html`<p class="static ${s.a} mid-${s.b}"></p>`);
    expect(el.querySelector("p")!.className).toBe("static x mid-y");
    vm.b = "z";
    await flush();
    expect(el.querySelector("p")!.className).toBe("static x mid-z");
  });

  it("sets a property with .prop, including objects (TPL-25)", () => {
    const data = { deep: [1, 2] };
    const { el } = show({}, () => html`<div .data=${data} .hidden=${true}></div>`);
    const div = el.querySelector("div") as HTMLDivElement & { data: unknown };
    expect(div.data).toEqual(data);
    expect(div.hidden).toBe(true);
    expect(div.hasAttribute(".data")).toBe(false);
  });

  it("toggles a boolean attribute with ?attr (TPL-25)", async () => {
    const { el, vm } = show({ off: true }, (s) => html`<button ?disabled=${s.off}>Go</button>`);
    const button = el.querySelector("button")!;
    expect(button.hasAttribute("disabled")).toBe(true);
    vm.off = false;
    await flush();
    expect(button.hasAttribute("disabled")).toBe(false);
  });
});

describe("events", () => {
  it("calls handleEvent() of an object handler", () => {
    const calls: string[] = [];
    const { el } = show({}, () => html`<button @click=${{ handleEvent: (e: Event) => calls.push(e.type) }}>x</button>`);
    el.querySelector("button")!.click();
    expect(calls).toEqual(["click"]);
  });

  it("passes the element as currentTarget and the host as this, and stopPropagation() stops outer handlers (TPL-6)", async () => {
    const calls: string[] = [];
    const { el, vm } = show(
      { stop: false },
      (s) =>
        html`<div @click=${function (this: Element, e: Event) {
          calls.push(`outer:${(e.currentTarget as Element).localName}:${this.localName}`);
        }}><button @click=${(e: Event) => {
          calls.push(`inner:${(e.currentTarget as Element).localName}`);
          if (s.stop) e.stopPropagation();
        }}>x</button></div>`,
    );
    const outside: string[] = [];
    el.addEventListener("click", (e) => outside.push((e.currentTarget as Element).localName));
    el.querySelector("button")!.click();
    expect(calls).toEqual(["inner:button", "outer:div:x-template-host"]);
    expect(outside).toEqual(["x-template-host"]);
    vm.stop = true;
    await flush();
    calls.length = 0;
    el.querySelector("button")!.click();
    expect(calls).toEqual(["inner:button"]);
  });

  it("adds a listener with @event and calls the latest handler (TPL-25)", async () => {
    const calls: string[] = [];
    const { el, vm } = show({ label: "first" }, (s) => html`<button @click=${(e: Event) => calls.push(`${s.label}:${e.type}`)}>x</button>`);
    const button = el.querySelector("button")!;
    button.click();
    vm.label = "second";
    await flush();
    button.click();
    expect(calls).toEqual(["first:click", "second:click"]);
  });

  it("listens to custom events with dashes in their names", () => {
    const seen: unknown[] = [];
    const { el } = show({}, () => html`<div @toggle-open=${(e: CustomEvent) => seen.push(e.detail)}><span></span></div>`);
    el.querySelector("span")!.dispatchEvent(new CustomEvent("toggle-open", { bubbles: true, detail: 42 }));
    expect(seen).toEqual([42]);
  });

  it("does not write event bindings to the DOM", () => {
    const { el } = show({}, () => html`<button @click=${() => {}}>x</button>`);
    expect(el.querySelector("button")!.getAttributeNames()).toEqual([]);
  });
});

describe("refs", () => {
  it("holds the element in an object ref while it is rendered", async () => {
    const ref = createRef<HTMLInputElement>();
    const { el, vm } = show({ shown: true }, (s) => (s.shown ? html`<input ref=${ref}>` : html`<p>gone</p>`));
    expect(ref.value).toBe(el.querySelector("input"));
    vm.shown = false;
    await flush();
    expect(ref.value).toBeNull();
  });

  it("calls a callback ref with the element and with null when it goes away (TPL-16)", async () => {
    const seen: (Element | null)[] = [];
    const callback = (e: Element | null) => seen.push(e);
    const { el, vm } = show({ shown: true }, (s) => html`${s.shown ? html`<canvas ref=${callback}></canvas>` : null}`);
    const canvas = el.querySelector("canvas");
    vm.shown = false;
    await flush();
    expect(seen).toEqual([canvas, null]);
  });

  it("never writes ref to the DOM (TPL-4)", () => {
    const ref = createRef();
    const { el } = show({}, () => html`<div ref=${ref}></div>`);
    expect(el.querySelector("div")!.hasAttribute("ref")).toBe(false);
  });
});

describe("form state", () => {
  it("compares .value with the live DOM, so typing is not overwritten (TPL-3)", async () => {
    const { el, vm } = show(
      { draft: "", other: 0 },
      (s) => html`
      <input .value=${s.draft} @input=${(e: Event) => (s.draft = (e.target as HTMLInputElement).value)}>
      <span>${s.other}</span>
    `,
    );
    const input = el.querySelector("input")!;
    let writes = 0;
    const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!;
    Object.defineProperty(input, "value", {
      get: () => descriptor.get!.call(input),
      set: (v) => {
        writes++;
        descriptor.set!.call(input, v);
      },
      configurable: true,
    });
    input.value = "abc";
    writes = 0;
    input.dispatchEvent(new Event("input"));
    await flush();
    expect(vm.draft).toBe("abc");
    vm.other = 1;
    await flush();
    expect(writes).toBe(0);
    expect(input.value).toBe("abc");
  });

  it("writes .value when the live DOM differs from the rendered value", async () => {
    const { el, vm } = show({ draft: "abc" }, (s) => html`<input .value=${s.draft}>`);
    const input = el.querySelector("input")!;
    expect(input.value).toBe("abc");
    vm.draft = "";
    await flush();
    expect(input.value).toBe("");
  });

  it("compares .checked with the live DOM (TPL-3)", async () => {
    const { el, vm } = show({ done: false, n: 0 }, (s) => html`<input type="checkbox" .checked=${s.done}><b>${s.n}</b>`);
    const box = el.querySelector("input")!;
    box.checked = true; // the user clicked, the model did not change
    vm.done = true;
    await flush();
    expect(box.checked).toBe(true);
    vm.done = false;
    await flush();
    expect(box.checked).toBe(false);
  });
});

describe("repeat", () => {
  const item = (id: number, label = String(id)) => ({ id, label });

  it("keeps each item's DOM by key when the list is reordered (TPL-11)", async () => {
    const { el, vm } = show(
      { items: [item(1), item(2), item(3)] },
      (s) => html`
      <ul>${repeat(
        s.items,
        (i) => i.id,
        (i) => html`<li>${i.label}</li>`,
      )}</ul>
    `,
    );
    const [a, b, c] = el.querySelectorAll("li");
    vm.items.reverse();
    await flush();
    const after = [...el.querySelectorAll("li")];
    expect(after.map((li) => li.textContent)).toEqual(["3", "2", "1"]);
    expect(after[0]).toBe(c);
    expect(after[1]).toBe(b);
    expect(after[2]).toBe(a);
  });

  it("adds new keys, removes missing ones and updates matched items in place", async () => {
    const { el, vm } = show(
      { items: [item(1), item(2), item(3)] },
      (s) => html`
      <ul>${repeat(
        s.items,
        (i) => i.id,
        (i) => html`<li>${i.label}</li>`,
      )}</ul>
    `,
    );
    const [, second] = el.querySelectorAll("li");
    vm.items.splice(0, 1);
    vm.items.push(item(4));
    vm.items[0].label = "two";
    await flush();
    const lis = [...el.querySelectorAll("li")];
    expect(lis.map((li) => li.textContent)).toEqual(["two", "3", "4"]);
    expect(lis[0]).toBe(second);
  });

  it("passes the index", () => {
    const { el } = show(
      { items: ["a", "b"] },
      (s) =>
        html`${repeat(
          s.items,
          (i) => i,
          (i, n) => html`<p>${n}:${i}</p>`,
        )}`,
    );
    expect([...el.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["0:a", "1:b"]);
  });

  it("renders an empty list, then a full one, then an empty one again", async () => {
    const { el, vm } = show(
      { items: [] as number[] },
      (s) =>
        html`<ul>${repeat(
          s.items,
          (i) => i,
          (i) => html`<li>${i}</li>`,
        )}</ul><p>end</p>`,
    );
    expect(el.querySelectorAll("li")).toHaveLength(0);
    vm.items.push(1, 2, 3);
    await flush();
    expect(el.querySelectorAll("li")).toHaveLength(3);
    vm.items = [];
    await flush();
    expect(el.querySelectorAll("li")).toHaveLength(0);
    expect(text(el, "p")).toBe("end");
  });

  it("keeps an element's DOM when an item is moved to the middle (TPL-11)", async () => {
    const { el, vm } = show(
      { items: [1, 2, 3, 4, 5] },
      (s) =>
        html`${repeat(
          s.items,
          (i) => i,
          (i) => html`<p>${i}</p>`,
        )}`,
    );
    const five = [...el.querySelectorAll("p")][4];
    vm.items.splice(4, 1);
    vm.items.splice(2, 0, 5);
    await flush();
    const ps = [...el.querySelectorAll("p")];
    expect(ps.map((p) => p.textContent)).toEqual(["1", "2", "5", "3", "4"]);
    expect(ps[2]).toBe(five);
  });

  it("re-renders only the item whose data changed, not the parent or the other items (TPL-12)", async () => {
    const counts = { items: 0 };
    const { el, vm, stats } = show(
      { items: [item(1), item(2), item(3)] },
      (s) =>
        html`<ul>${repeat(
          s.items,
          (i) => i.id,
          (i) => {
            counts.items++;
            return html`<li>${i.label}</li>`;
          },
        )}</ul>`,
    );
    const parent = stats.renders;
    counts.items = 0;
    vm.items[1].label = "changed";
    await flush();
    expect([...el.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["1", "changed", "3"]);
    expect(stats.renders).toBe(parent);
    expect(counts.items).toBe(1);
  });

  it("re-renders every item when the parent re-renders, so captured values stay current (TPL-13)", async () => {
    const { el, vm } = show({ items: [item(1), item(2)], selected: 1 }, (s) => {
      const selected = s.selected;
      return html`<ul>${repeat(
        s.items,
        (i) => i.id,
        (i) => html`<li class=${i.id === selected ? "on" : ""}>${i.label}</li>`,
      )}</ul>`;
    });
    vm.selected = 2;
    await flush();
    expect([...el.querySelectorAll("li")].map((li) => li.className)).toEqual(["", "on"]);
  });

  it("stops tracking removed items", async () => {
    const counts = { items: 0 };
    const { vm } = show(
      { items: [item(1), item(2)] },
      (s) =>
        html`${repeat(
          s.items,
          (i) => i.id,
          (i) => {
            counts.items++;
            return html`<p>${i.label}</p>`;
          },
        )}`,
    );
    const removed = vm.items[0];
    vm.items.splice(0, 1);
    await flush();
    counts.items = 0;
    removed.label = "gone";
    await flush();
    expect(counts.items).toBe(0);
  });

  it("swaps two items by moving only them (TPL-11)", async () => {
    const { el, vm } = show(
      { items: [0, 1, 2, 3, 4, 5, 6, 7] },
      (s) =>
        html`<div>${repeat(
          s.items,
          (i) => i,
          (i) => html`<p>${i}</p>`,
        )}</div>`,
    );
    const moved: Node[] = [];
    new MutationObserver((records) => records.forEach((r) => moved.push(...r.addedNodes))).observe(el.querySelector("div")!, {
      childList: true,
    });
    const before = [...el.querySelectorAll("p")];
    [vm.items[1], vm.items[6]] = [vm.items[6], vm.items[1]];
    await flush();
    await Promise.resolve();
    const ps = [...el.querySelectorAll("p")];
    expect(ps.map((p) => p.textContent)).toEqual(["0", "6", "2", "3", "4", "5", "1", "7"]);
    expect(ps[1]).toBe(before[6]);
    expect(moved.filter((n) => n.nodeName === "P")).toHaveLength(2);
  });

  it("keeps every element through random insertions, removals and moves", async () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const { el, vm } = show(
      { items: [] as number[] },
      (s) =>
        html`<p>x</p>${repeat(
          s.items,
          (i) => i,
          (i) => html`<i>${i}</i>`,
        )}<p>y</p>`,
    );
    let next = 0;
    const nodes = new Map<number, Element>();
    for (let round = 0; round < 60; round++) {
      let items = [...vm.items];
      for (let k = random(4); k > 0; k--) items.splice(random(items.length + 1), 0, next++);
      for (let k = random(3); k > 0 && items.length; k--) items.splice(random(items.length), 1);
      if (round % 3 === 0) items = items.sort(() => random(3) - 1);
      vm.items = items;
      await flush();
      const shown = [...el.querySelectorAll("i")];
      expect(shown.map((i) => Number(i.textContent))).toEqual(items);
      for (const node of shown) {
        const id = Number(node.textContent);
        if (nodes.has(id)) expect(nodes.get(id)).toBe(node);
        nodes.set(id, node);
      }
      expect(el.firstElementChild!.textContent).toBe("x");
      expect(el.lastElementChild!.textContent).toBe("y");
    }
  });

  it("keeps an item's DOM in step when the item switches to another template, text or nothing", async () => {
    const rows = [
      { id: 1, kind: "plain" },
      { id: 2, kind: "plain" },
      { id: 3, kind: "plain" },
    ];
    const { el, vm } = show(
      { rows },
      (s) =>
        html`<ul>${repeat(
          s.rows,
          (r) => r.id,
          (r) =>
            // Text and nothing are not templates, but the renderer takes them: a list item can switch to either.
            (r.kind === "plain"
              ? html`<li>${r.id}</li>`
              : r.kind === "bold"
                ? html`<li><b>${r.id}</b></li>`
                : r.kind === "text"
                  ? `text ${r.id}`
                  : null) as Template,
        )}</ul>`,
    );
    vm.rows[1].kind = "bold";
    await flush();
    expect(el.querySelector("ul")!.innerHTML.replace(/<!--.*?-->/g, "")).toBe("<li>1</li><li><b>2</b></li><li>3</li>");
    vm.rows[1].kind = "text";
    vm.rows[2].kind = "none";
    await flush();
    expect(el.querySelector("ul")!.textContent).toBe("1text 2");
    vm.rows.reverse();
    await flush();
    expect(el.querySelector("ul")!.textContent).toBe("text 21");
    vm.rows.splice(1, 1);
    await flush();
    expect(el.querySelector("ul")!.innerHTML.replace(/<!--.*?-->/g, "")).toBe("<li>1</li>");
  });

  it("moves items whose template has several root nodes", async () => {
    const { el, vm } = show(
      { items: [1, 2, 3, 4] },
      (s) =>
        html`<dl>${repeat(
          s.items,
          (i) => i,
          (i) => html`<dt>${i}</dt><dd>${i * 10}</dd>`,
        )}</dl>`,
    );
    const dts = [...el.querySelectorAll("dt")];
    vm.items.reverse();
    await flush();
    expect([...el.querySelectorAll("dt, dd")].map((n) => n.textContent)).toEqual(["4", "40", "3", "30", "2", "20", "1", "10"]);
    expect([...el.querySelectorAll("dt")]).toEqual(dts.reverse());
  });

  it("with selector(), selecting re-renders only the previous and the new selected item", async () => {
    const counts = { items: 0 };
    let isSelected: ((id: number) => boolean) | undefined;
    const { el, vm } = show({ items: [item(1), item(2), item(3), item(4)], selected: 1 }, (s) => {
      isSelected ??= selector(() => s.selected);
      const selected = isSelected;
      return html`<ul>${repeat(
        s.items,
        (i) => i.id,
        (i) => {
          counts.items++;
          return html`<li class=${selected(i.id) ? "on" : ""}>${i.label}</li>`;
        },
      )}</ul>`;
    });
    counts.items = 0;
    vm.selected = 3;
    await flush();
    expect([...el.querySelectorAll("li")].map((li) => li.className)).toEqual(["", "", "on", ""]);
    expect(counts.items).toBe(2);
  });

  it("reports duplicate keys (TPL-14)", () => {
    const errors = captureErrors(() => {
      show(
        { items: [item(1), item(1)] },
        (s) =>
          html`${repeat(
            s.items,
            (i) => i.id,
            (i) => html`<p>${i.label}</p>`,
          )}`,
      );
    });
    expect(String(errors[0])).toMatch(/duplicate key/i);
  });

  it("matches plain arrays by position (TPL-15)", async () => {
    const { el, vm } = show({ items: ["a", "b"] }, (s) => html`${s.items.map((i) => html`<p>${i}</p>`)}`);
    const [first] = el.querySelectorAll("p");
    vm.items.reverse();
    await flush();
    const ps = [...el.querySelectorAll("p")];
    expect(ps[0]).toBe(first);
    expect(ps.map((p) => p.textContent)).toEqual(["b", "a"]);
  });
});

describe("helpers", () => {
  it("choose renders the case for the value, or the fallback", async () => {
    const { el, vm } = show(
      { filter: "all" as string },
      (s) =>
        html`<p>${choose(
          s.filter,
          {
            all: () => html`all todos`,
            active: () => html`<b>active</b>`,
          },
          () => html`unknown`,
        )}</p>`,
    );
    expect(text(el, "p")).toBe("all todos");
    vm.filter = "active";
    await flush();
    expect(text(el, "p b")).toBe("active");
    vm.filter = "weird";
    await flush();
    expect(text(el, "p")).toBe("unknown");
  });

  it("choose renders nothing for a missing case without a fallback", () => {
    const { el } = show({}, () => html`<p>[${choose("x" as string, { y: () => html`y` })}]</p>`);
    expect(text(el, "p")).toBe("[]");
  });

  it("class takes a string, an array or an object, and keeps up with changes (TPL-20)", async () => {
    const { el, vm } = show(
      { done: false },
      (s) => html`<li class=${["item", s.done && "done", null, ["a", { b: true, c: 0 }], { d: 1 }]}></li>`,
    );
    expect(el.querySelector("li")!.className).toBe("item a b d");
    vm.done = true;
    await flush();
    expect(el.querySelector("li")!.className).toBe("item done a b d");
    const object = show({ done: false }, (s) => html`<li class=${{ item: true, done: s.done, 3: 2 }}></li>`);
    expect(object.el.querySelector("li")!.className).toBe("3 item");
    object.vm.done = true;
    await flush();
    expect(object.el.querySelector("li")!.className).toBe("3 item done");
    const plain = show({}, () => html`<li class=${"x y"}></li><i class=${[false, 7, true]}></i><b class=${{}}></b>`);
    expect(plain.el.querySelector("li")!.className).toBe("x y");
    expect(plain.el.querySelector("i")!.getAttribute("class")).toBe("7");
    expect(plain.el.querySelector("b")!.hasAttribute("class")).toBe(false);
  });

  it("class maps arrays and objects inside an interpolated value too", () => {
    const { el } = show({}, () => html`<li class="row ${["a", { b: true }]} ${null}"></li>`);
    expect(el.querySelector("li")!.className).toBe("row a b ");
  });

  it("style takes a string or an object: camelCase in kebab case, custom properties kept, empty entries left out (TPL-20)", async () => {
    const { el, vm } = show(
      { w: 10 },
      (s) =>
        html`<div style=${{ width: `${s.w}px`, backgroundColor: "red", "--accent": 4, color: null, top: undefined, left: false, opacity: 0.5 }}></div>`,
    );
    const div = el.querySelector("div")!;
    expect(div.getAttribute("style")).toBe("width:10px;background-color:red;--accent:4;opacity:0.5");
    vm.w = 20;
    await flush();
    expect(div.getAttribute("style")).toContain("width:20px");
    const text = show(
      {},
      () => html`<p style=${"color: red"}></p><i style="margin: ${{ a: 1 }}"></i><b style=${{ color: null }}></b><u style=${true}></u>`,
    );
    expect(text.el.querySelector("p")!.getAttribute("style")).toBe("color: red");
    expect(text.el.querySelector("i")!.getAttribute("style")).toBe("margin: a:1");
    expect(text.el.querySelector("b")!.hasAttribute("style")).toBe(false);
    expect(text.el.querySelector("u")!.getAttribute("style")).toBe("true");
  });

  it("unsafeHTML inserts markup as it is", async () => {
    const { el, vm } = show({ md: "<em>rendered</em> markdown" }, (s) => html`<div>${unsafeHTML(s.md)}</div>`);
    expect(text(el, "div em")).toBe("rendered");
    vm.md = "<strong>new</strong>";
    await flush();
    expect(el.querySelector("em")).toBeNull();
    expect(text(el, "div strong")).toBe("new");
  });

  it("supports helpers that are plain functions returning templates", () => {
    const icon = (name: string, label?: string) =>
      html`<svg class="icon" role="img" aria-label=${label ?? ""}><use href=${`/icons.svg#${name}`}></use></svg>`;
    const { el } = show({}, () => html`<button>${icon("trash", "Delete")}</button>`);
    expect(el.querySelector("svg")!.getAttribute("aria-label")).toBe("Delete");
    expect(el.querySelector("use")!.getAttribute("href")).toBe("/icons.svg#trash");
  });

  it("css returns a constructable stylesheet", () => {
    const sheet = css`p { color: red; }`;
    expect(sheet).toBeInstanceOf(CSSStyleSheet);
  });
});

describe("re-rendering", () => {
  it("batches several changes into a single render (RX-9)", async () => {
    const { vm, stats } = show({ a: 1, b: 2 }, (s) => html`${s.a}${s.b}`);
    expect(stats.renders).toBe(1);
    vm.a = 10;
    vm.b = 20;
    vm.a = 11;
    expect(stats.renders).toBe(1);
    await flush();
    expect(stats.renders).toBe(2);
  });

  it("re-renders only for what the last render read", async () => {
    const { vm, stats } = show({ a: 1, unread: 0 }, (s) => html`${s.a}`);
    vm.unread = 5;
    await flush();
    expect(stats.renders).toBe(1);
  });

  it("re-renders in the next microtask", async () => {
    const { el, vm } = show({ a: "x" }, (s) => html`<p>${s.a}</p>`);
    vm.a = "y";
    expect(text(el, "p")).toBe("x");
    await Promise.resolve();
    await Promise.resolve();
    expect(text(el, "p")).toBe("y");
  });

  it("re-renders at once when asked to with flush", () => {
    const { el, vm } = show({ a: "x" }, (s) => html`<p>${s.a}</p>`);
    vm.a = "y";
    flush();
    expect(text(el, "p")).toBe("y");
  });

  it("calls rendered(vm) once each render has committed, the DOM up to date, tracking nothing (RX-13)", () => {
    const vm = { text: "a", aside: "!", seen: [] as string[] };
    render(RenderedHost, vm);
    expect(vm.seen).toEqual(["a!"]);
    vm.text = "b";
    flush();
    expect(vm.seen).toEqual(["a!", "b!"]);
    vm.aside = "?";
    flush();
    expect(vm.seen).toEqual(["a!", "b!"]);
  });

  it("renders mock methods with `this` bound to the observable mock", async () => {
    const vm = {
      count: 0,
      bump() {
        this.count++;
      },
      render(): Template {
        return html`<button @click=${() => this.bump()}>${this.count}</button>`;
      },
    };
    const el = render(TemplateHost, vm);
    el.querySelector("button")!.click();
    await flush();
    expect(text(el, "button")).toBe("1");
  });

  it("stops re-rendering once the element is removed (RX-11)", async () => {
    const spy = vi.fn();
    const { el, vm } = show({ a: 1 }, (s) => {
      spy();
      return html`${s.a}`;
    });
    el.remove();
    // Teardown waits a microtask, in case the element is only being moved: a flush before it still draws.
    await settle();
    vm.a = 2;
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("runs a ref's callback once its element is in the page, a template deeper too (TPL-16)", async () => {
    const el = mount<RefConnected & RefConnectedProps & HTMLElement>("x-ref-connected");
    await settle();
    el.open = true;
    await settle();
    expect(el.seen).toEqual([true, true]);
  });

  it("draws SVG content as SVG elements, and draws it again when it changes", async () => {
    const el = mount<SvgShapes & SvgShapesProps & HTMLElement>("x-svg-shapes", (e) => (e.shapes = `<rect width="5" height="5"></rect>`));
    await settle();
    const rect = el.querySelector("svg > rect");
    expect(rect?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(el.querySelectorAll("svg svg")).toHaveLength(0);
    el.shapes = `<circle r="2"></circle>`;
    await settle();
    expect(el.querySelector("svg > rect")).toBeNull();
    expect(el.querySelector("svg > circle")?.namespaceURI).toBe("http://www.w3.org/2000/svg");
  });

  it("has a child's refs set by the time its rendered() runs, drawn inside another's template", async () => {
    // Drawn as the parent first connects (outside the scheduler's run).
    const parent = mount<HTMLElement & { show: boolean }>("x-ref-parent");
    await settle();
    const child = parent.querySelector("x-ref-in-rendered") as RefInRendered & HTMLElement;
    expect(child.seen[0]).toBe(true);
  });
});
