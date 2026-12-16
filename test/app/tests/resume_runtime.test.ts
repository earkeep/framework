/**
 * Resuming a server's drawing (SSR-26, SSR-28): the doc's examples as the server writes them are put in a page with no
 * bootstrap, so each host's script is read when its element connects. The elements keep the server's nodes, set the parts
 * the client's state differs on, and go on updating them; stale hosts are drawn again.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { UIElement } from "../../../src/element.ts";
import { html, repeat } from "../../../src/template.ts";
import { spread } from "../../../src/spread.ts";
import { reactive } from "../../../src/reactivity.ts";
import { configureResume, registry } from "../../../src/resume/client.ts";
import { fnv1a } from "../../../src/resume/wire.ts";
import { card, filesList, hello, inBrowser, link, nested, panel, pin, script, summary, table, tables } from "./resume_pages.ts";
import { settle } from "./helpers.ts";

/** What the client knows: the state the server drew; a test sets another before connecting to see the page corrected. */
const state = reactive({
  hi: "Hi",
  title: "Notes",
  name: "Ada",
  count: 2,
  url: "/docs",
  open: true,
  files: ["notes.md", "todo.md"],
  pinned: 0,
  saved: 0,
});

class EkHello extends UIElement {
  render() {
    return html`<p>${state.name}</p>`;
  }
}
class EkLink extends UIElement {
  render() {
    return html`<a href=${state.url} class="link">Docs</a>`;
  }
}
class EkPin extends UIElement {
  render() {
    const pinned = () => void state.pinned++;
    return this.parentElement?.localName === "li"
      ? html`<button @click=${pinned}>Pin</button>`
      : html`<form @submit.prevent=${() => void state.saved++}><button @click=${pinned}>Pin</button></form>`;
  }
}
class EkSummary extends UIElement {
  render() {
    return html`<h2>Hello ${state.name}, you have ${state.count} files</h2>`;
  }
}
class EkPanel extends UIElement {
  render() {
    return html`<section>${state.open ? html`<div class="panel">${state.hi}</div>` : null}</section>`;
  }
}
class EkFilesList extends UIElement {
  render() {
    return this.hasAttribute("nested")
      ? html`<ul><li><ek-pin .path=${"a.md"}></ek-pin></li></ul>`
      : html`<ul>${repeat(
          state.files,
          (f) => f,
          (f) => html`<li>${f}</li>`,
        )}</ul>`;
  }
}
class EkCard extends UIElement {
  static shadow = true;
  render() {
    return html`<h3>${state.title}</h3><slot></slot>`;
  }
}
class EkNote extends UIElement {
  render() {
    return html`<div>Hi ${state.name}<b>!</b></div>`;
  }
}
class EkTable extends UIElement {
  render() {
    return html`<table><tr><td>${state.count + 5}</td></tr></table>`;
  }
}

/** What the attribute-position bindings read: a ref the host fills, the record of a spread, a select's choices, a log of what ran. */
const bindings = reactive({
  attrs: { "data-a": "1", title: "from spread", "@click": () => void bindings.log.push("click") } as Record<string, unknown>,
  picked: ["b"],
  title: "first",
  text: "server",
  on: false,
  pick: "a",
  log: [] as string[],
});
let held: Element | null = null;

class EkRef extends UIElement {
  render() {
    return html`<p ref=${(el: Element | null) => (held = el)}>${state.name}</p>`;
  }
}
class EkSpread extends UIElement {
  render() {
    return html`<p class="base" title="static" ${spread(bindings.attrs)}>x</p>`;
  }
}
class EkTitled extends UIElement {
  render() {
    return html`<b class=${"k"}>${state.name}</b><p title=${bindings.title} @click=${() => {}} ${spread(bindings.attrs)}>x</p>`;
  }
}
class EkField extends UIElement {
  render() {
    return html`<input .value=${bindings.text}><input type="checkbox" .checked=${bindings.on}><select .value=${bindings.pick}><option value="" disabled>-</option><option value="a">A</option><option value="b">B</option></select><select multiple><option .selected=${bindings.on}>O</option></select>`;
  }
}
class EkExpando extends UIElement {
  render() {
    return html`<p .value=${bindings.text}>x</p>`;
  }
}
class EkSpreadField extends UIElement {
  render() {
    return html`<input ${spread({ ".value": bindings.text })}>`;
  }
}
class EkChoices extends UIElement {
  render() {
    return html`<select multiple .selectedValues=${bindings.picked}><option value="a">A</option><option value="b">B</option></select>`;
  }
}
class EkGlobal extends UIElement {
  render() {
    return html`<p @document:keydown=${() => void bindings.log.push("key")}>${state.name}</p>`;
  }
}

beforeAll(() => {
  configureResume({ tables });
  for (const [tag, ctor] of Object.entries({
    "ek-hello": EkHello,
    "ek-link": EkLink,
    "ek-pin": EkPin,
    "ek-summary": EkSummary,
    "ek-panel": EkPanel,
    "ek-files-list": EkFilesList,
    "ek-card": EkCard,
    "ek-table": EkTable,
    "ek-note": EkNote,
    "ek-ref": EkRef,
    "ek-spread": EkSpread,
    "ek-choices": EkChoices,
    "ek-titled": EkTitled,
    "ek-field": EkField,
    "ek-expando": EkExpando,
    "ek-spread-field": EkSpreadField,
    "ek-global": EkGlobal,
  })) {
    if (!customElements.get(tag)) customElements.define(tag, ctor);
  }
});

let warn: MockInstance;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  held = null;
  bindings.log = [];
  bindings.picked = ["b"];
  bindings.title = "first";
  Object.assign(bindings, { text: "server", on: false, pick: "a" });
  bindings.attrs = { "data-a": "1", title: "from spread", "@click": () => void bindings.log.push("click") };
  Object.assign(state, {
    hi: "Hi",
    title: "Notes",
    name: "Ada",
    count: 2,
    url: "/docs",
    open: true,
    files: ["notes.md", "todo.md"],
    pinned: 0,
    saved: 0,
  });
});

/** The server's page, parsed but not yet in the document: what it holds is upgraded when it is connected. */
function served(markup: string) {
  const box = document.createElement("div");
  box.innerHTML = markup;
  return box;
}

/** Connect a server's page, as the browser does once the element modules have loaded; the drawing must have been adopted whole. */
async function resume(box: HTMLElement, mismatches = false) {
  document.body.append(box);
  await settle();
  if (!mismatches) expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([]);
  return box;
}

/** The text of `el` without the markers a drawing is adopted through. */
const shown = (el: Element) => el.innerHTML.replace(/<!--\[-->|<!--\]-->/g, "");

describe("a host with one part, read without the bootstrap (SSR-28)", () => {
  it("keeps the server's nodes, sets the text the client holds, and goes on updating it", async () => {
    const box = served(hello());
    const p = box.querySelector("p")!;
    await resume(box);
    expect(box.querySelector("p")).toBe(p);
    expect(shown(box.firstElementChild!)).toBe("<p>Ada</p>");
    state.name = "Linus";
    await settle();
    expect(shown(box.firstElementChild!)).toBe("<p>Linus</p>");
    expect(box.querySelector("p")).toBe(p);
  });

  it("takes the host out of the registry, with its script", async () => {
    const box = served(hello());
    await resume(box);
    expect(registry().has(box.firstElementChild!)).toBe(false);
    expect(box.querySelector("script")).toBeNull();
  });

  it("2. sets an attribute part", async () => {
    const box = served(link());
    const a = box.querySelector("a")!;
    await resume(box);
    expect(box.querySelector("a")).toBe(a);
    expect(a.getAttribute("href")).toBe("/docs");
    expect(a.className).toBe("link");
  });
});

describe("text beside static text", () => {
  it("4. keeps both parts and the static text between them, splitting the text only as the host adopts it (SSR-25)", async () => {
    const box = served(summary());
    const h2 = box.querySelector("h2")!;
    const texts = () => [...h2.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent);
    // The text is one node until the host adopts it, which splits it where the parts are.
    expect(texts()).toEqual(["Hello Ada, you have 2 files"]);
    await resume(box);
    expect(box.querySelector("h2")).toBe(h2);
    expect(texts()).toContain("Hello ");
    expect(shown(h2)).toBe("Hello Ada, you have 2 files");
    state.count = 12;
    await settle();
    expect(shown(h2)).toBe("Hello Ada, you have 12 files");
    state.name = "Grace Hopper";
    await settle();
    expect(shown(h2)).toBe("Hello Grace Hopper, you have 12 files");
  });

  it("holds when the value is empty, which the server's text has no node for", async () => {
    // Example 4 with an empty name: "Hello , you have 2 files", the first part of length 0.
    state.name = "";
    const empty = summary()
      .replace("Hello Ada, you have 2 files", "Hello , you have 2 files")
      .replace('"f":6,"l":3', '"f":6,"l":0')
      .replace('"f":20,"l":1', '"f":17,"l":1');
    const box = served(empty);
    const h2 = box.querySelector("h2")!;
    await resume(box);
    expect(box.querySelector("h2")).toBe(h2);
    expect(shown(h2)).toBe("Hello , you have 2 files");
    state.name = "Ada";
    await settle();
    expect(shown(h2)).toBe("Hello Ada, you have 2 files");
  });

  it("holds an empty part that is all of its element, which has no text node at all", async () => {
    state.name = "";
    const box = served(hello(""));
    const p = box.querySelector("p")!;
    await resume(box);
    expect(box.querySelector("p")).toBe(p);
    state.name = "Ada";
    await settle();
    expect(shown(p)).toBe("Ada");
  });

  it("holds text that has an element after it in the same gap", async () => {
    const box = served(
      `<ek-note><div>Hi Ada<b>!</b></div>${script({ v: 7, c: 8, s: fnv1a("div,b"), p: [{ k: 0, a: [0], f: 3, l: 3 }] })}</ek-note>`,
    );
    const div = box.querySelector("div")!;
    await resume(box);
    expect(box.querySelector("div")).toBe(div);
    state.name = "Grace";
    await settle();
    expect(shown(div)).toBe("Hi Grace<b>!</b>");
  });

  it("sets what the client holds when it is not what the server drew, and says so", async () => {
    state.name = "Grace";
    state.count = 3;
    const box = served(summary());
    const h2 = box.querySelector("h2")!;
    await resume(box, true);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([
      expect.stringContaining('expected text "Grace", found "Ada"'),
      expect.stringContaining('expected text "3", found "2"'),
    ]);
    expect(box.querySelector("h2")).toBe(h2);
    expect(shown(h2)).toBe("Hello Grace, you have 3 files");
  });
});

describe("a conditional", () => {
  it("5. open: adopts the branch, and removes it when the state closes", async () => {
    const box = served(panel(true));
    const div = box.querySelector("div")!;
    await resume(box);
    expect(box.querySelector("div")).toBe(div);
    expect(div.textContent).toBe("Hi");
    state.open = false;
    await settle();
    expect(box.querySelector("div")).toBeNull();
    state.open = true;
    await settle();
    expect(box.querySelector("div")!.textContent).toBe("Hi");
  });

  it("an item that says nothing of its parts is drawn again by the client", async () => {
    const box = served(panel(true).replace(',"q":[{"k":0,"a":[0],"g":0,"f":0}]', ""));
    await resume(box, true);
    expect(box.querySelector("div")!.textContent).toBe("Hi");
  });

  it("a range whose position is left out is at the start of its element", async () => {
    state.open = false;
    const box = served(panel(false).replace('"r":0,', ""));
    const section = box.querySelector("section")!;
    await resume(box);
    state.open = true;
    await settle();
    expect(box.querySelector("section")).toBe(section);
    expect(section.textContent).toBe("Hi");
  });

  it("5. closed: an empty range that draws the branch when the state opens", async () => {
    state.open = false;
    const box = await resume(served(panel(false)));
    expect(box.querySelector("div")).toBeNull();
    state.open = true;
    await settle();
    expect(box.querySelector("div")!.textContent).toBe("Hi");
  });

  it("draws the other branch again when the client chose it, and keeps the rest", async () => {
    state.open = false;
    const box = served(panel(true));
    const section = box.querySelector("section")!;
    await resume(box, true);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([
      expect.stringContaining("Hydration mismatch in <ek-panel>: expected nothing"),
    ]);
    expect(box.querySelector("section")).toBe(section);
    expect(box.querySelector("div")).toBeNull();
  });
});

describe("a repeat", () => {
  it("6. keeps each item's node, then reorders, inserts and removes by key", async () => {
    const box = served(filesList());
    const [notes, todo] = [...box.querySelectorAll("li")];
    await resume(box);
    expect([...box.querySelectorAll("li")]).toEqual([notes, todo]);
    state.files = ["todo.md", "notes.md"];
    await settle();
    expect([...box.querySelectorAll("li")]).toEqual([todo, notes]);
    state.files = ["todo.md", "new.md", "notes.md"];
    await settle();
    const items = [...box.querySelectorAll("li")];
    expect(items.map((li) => li.textContent)).toEqual(["todo.md", "new.md", "notes.md"]);
    expect(items[0]).toBe(todo);
    expect(items[2]).toBe(notes);
    state.files = ["new.md"];
    await settle();
    expect([...box.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["new.md"]);
    state.files = [];
    await settle();
    expect(box.querySelectorAll("li")).toHaveLength(0);
  });

  it("draws the items again that the client's list does not have in the server's order", async () => {
    state.files = ["notes.md", "todo.md", "extra.md"];
    const box = served(filesList());
    await resume(box, true);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining("expected 3 items, found 2")]);
    expect([...box.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["notes.md", "todo.md", "extra.md"]);
  });

  it("an empty repeat on both sides", async () => {
    state.files = [];
    const markup = `<ek-files-list><ul></ul>${script({ v: 7, c: 5, s: 1177371845, p: [{ k: 4, a: [0], r: 0, m: 0 }] })}</ek-files-list>`;
    const sig = (await import("../../../src/resume/wire.ts")).fnv1a("ul");
    const box = await resume(served(markup.replace("1177371845", String(sig))));
    expect(box.querySelectorAll("li")).toHaveLength(0);
    state.files = ["a.md"];
    await settle();
    expect(box.querySelector("li")!.textContent).toBe("a.md");
  });
});

describe("events", () => {
  it("3. adopt the nodes, and the handlers run on them", async () => {
    const box = served(pin());
    const form = box.querySelector("form")!;
    const button = box.querySelector("button")!;
    await resume(box);
    expect(box.querySelector("form")).toBe(form);
    const submit = new Event("submit", { bubbles: true, cancelable: true });
    form.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
    expect(state.saved).toBe(1);
    button.click();
    expect(state.pinned).toBe(1);
  });
});

describe("a nested host", () => {
  it("7. each host adopts its own drawing, whichever connects first", async () => {
    const box = served(nested());
    const button = box.querySelector("button")!;
    const ul = box.querySelector("ul")!;
    await resume(box);
    expect(box.querySelector("button")).toBe(button);
    expect(box.querySelector("ul")).toBe(ul);
    button.click();
    expect(state.pinned).toBe(1);
    expect(registry().has(box.querySelector("ek-pin")!)).toBe(false);
  });
});

describe("a host with a shadow root", () => {
  /** The server's `<template shadowrootmode>`, as the browser's parser makes it of the page. */
  function withShadow(markup: string) {
    const box = served(markup);
    const host = box.querySelector("ek-card")!;
    const template = host.querySelector("template")!;
    host.attachShadow({ mode: "open" }).append(template.content);
    template.remove();
    return box;
  }

  it("8. the path enters the shadow root, and the adopted style does not break it", async () => {
    const box = withShadow(card());
    const host = box.querySelector("ek-card")!;
    const h3 = host.shadowRoot!.querySelector("h3")!;
    await resume(box);
    expect(host.shadowRoot!.querySelector("h3")).toBe(h3);
    expect(h3.textContent).toBe("Notes");
    expect(host.shadowRoot!.querySelector("style")).toBeNull();
    expect(host.textContent).toBe("Light text");
  });
});

describe("a table", () => {
  it.skipIf(!inBrowser)("9. the path counts the tbody the parser inserted", async () => {
    const box = served(table());
    const td = box.querySelector("td")!;
    await resume(box);
    expect(box.querySelector("td")).toBe(td);
    expect(td.textContent).toBe("7");
  });
});

describe("stale hosts are drawn again, and only they", () => {
  const stale = async (markup: string) => {
    const box = served(`${markup}${hello("Ada")}`);
    const first = box.querySelector("p")!;
    const other = box.querySelectorAll("p")[1];
    await resume(box);
    return { box, first, other };
  };

  it("11. a signature that does not match the tree", async () => {
    const injected = hello().replace("<ek-hello><p>", '<ek-hello><div class="ext"></div><p>');
    const { box, first, other } = await stale(injected);
    expect(box.querySelector("p")).not.toBe(first);
    expect(box.querySelector("div.ext")).toBeNull();
    expect(box.querySelectorAll("p")[1]).toBe(other);
    expect(box.firstElementChild!.textContent).toBe("Ada");
  });

  it("a host the bootstrap marked with 0", async () => {
    const box = served(hello());
    registry().set(box.firstElementChild!, 0);
    const p = box.querySelector("p")!;
    await resume(box);
    expect(box.querySelector("p")).not.toBe(p);
    expect(registry().has(box.firstElementChild!)).toBe(false);
  });

  it("a script of another build (SSR-33)", async () => {
    const { box, first } = await stale(hello().replace('"v":7', '"v":8'));
    expect(box.querySelector("p")).not.toBe(first);
  });

  it("a script that names another tag", async () => {
    const { box, first } = await stale(hello().replace('"c":0', '"c":1'));
    expect(box.querySelector("p")).not.toBe(first);
  });

  it("a script that is not JSON, or has no signature", async () => {
    const broken = await stale(hello().replace('{"v":7', "{v:7"));
    expect(broken.box.querySelector("p")).not.toBe(broken.first);
    const bare = await stale(`<ek-hello><p>Ada</p>${script({ v: 7 })}</ek-hello>`);
    expect(bare.box.querySelector("p")).not.toBe(bare.first);
  });

  it("a path that leads nowhere", async () => {
    const { box, first } = await stale(hello().replace('"a":[0]', '"a":[4,0]'));
    expect(box.querySelector("p")).not.toBe(first);
  });

  it("a path that leads into a shadow root the host does not have, or through a node that is not there", async () => {
    const noShadow = await stale(hello().replace('"a":[0]', '"a":[-1,0]'));
    expect(noShadow.box.querySelector("p")).not.toBe(noShadow.first);
    const missing = await stale(hello().replace('"a":[0]', '"a":[3,0,0]'));
    expect(missing.box.querySelector("p")).not.toBe(missing.first);
  });

  it("a range whose elements are not there", async () => {
    const { box, first } = await stale(panel(true).replace('"m":1', '"m":3'));
    expect(box.querySelector("div")).not.toBe(first);
    expect(box.querySelector("div")!.textContent).toBe("Hi");
  });

  it("a part whose gap holds less than the script says", async () => {
    const { box } = await stale(summary().replace('"f":20', '"f":90'));
    expect(shown(box.querySelector("h2")!)).toBe("Hello Ada, you have 2 files");
  });
});

describe("what is not a server's drawing", () => {
  it("a host with no script, or created by the client, renders as ever", async () => {
    const box = served("<ek-hello></ek-hello>");
    await resume(box);
    expect(shown(box)).toBe("<ek-hello><p>Ada</p></ek-hello>");
    const made = document.createElement("ek-hello");
    document.body.append(made);
    await settle();
    expect(made.textContent).toBe("Ada");
    made.remove();
  });

  it("a page of markers is not adopted: markers in the page's HTML are no record, so the host draws its own nodes (SSR-26)", async () => {
    const box = served("<ek-hello><!--[--><p>Ada</p><!--]--></ek-hello>");
    const p = box.querySelector("p")!;
    await resume(box);
    // The host has no script, so nothing is cleared and nothing adopted: it draws new nodes, beside what the page held.
    const all = [...box.querySelectorAll("p")];
    expect(all).toHaveLength(2);
    expect(all).toContain(p);
    const drawn = all.find((one) => one !== p)!;
    expect(drawn.textContent).toBe("Ada");
    state.name = "Linus";
    await settle();
    expect(drawn.textContent).toBe("Linus");
    expect(p.textContent).toBe("Ada");
  });

  it("a fragment is no host", async () => {
    const { render } = await import("../../../src/template.ts");
    const fragment = document.createDocumentFragment();
    render(html`<b>x</b>`, fragment, { host: null });
    expect(fragment.querySelector("b")!.textContent).toBe("x");
  });
});

describe("bindings in attribute position (BLD-18)", () => {
  const page = (tag: string, c: number, inner: string, p: object[], signature: string, attrs = "") =>
    `<${tag}${attrs}>${inner}${script({ v: 7, c, s: fnv1a(signature), p })}</${tag}>`;

  it("a ref points at the server's node once the host wakes", async () => {
    const box = served(page("ek-ref", 13, "<p>Ada</p>", [{ k: 0, a: [0], g: 0, f: 0 }], "p"));
    const p = box.querySelector("p")!;
    await resume(box);
    expect(held).toBe(p);
    expect(box.querySelector("p")).toBe(p);
    state.name = "Linus";
    await settle();
    expect(shown(p)).toBe("Linus");
  });

  it("a spread keeps the server's attributes and takes a listener, and what it drops is gone, not put back as the server wrote it (TPL-24)", async () => {
    const box = served(page("ek-spread", 14, '<p class="base" title="from spread" data-a="1">x</p>', [{ k: 3, a: [0], n: 0 }], "p"));
    const p = box.querySelector("p")!;
    await resume(box);
    expect(box.querySelector("p")).toBe(p);
    expect(p.getAttribute("data-a")).toBe("1");
    p.click();
    expect(bindings.log).toEqual(["click"]);
    // A key leaves the record: the attribute it added is removed, and the static one it overrode is the template's again.
    bindings.attrs = { title: "again" };
    await settle();
    expect(p.hasAttribute("data-a")).toBe(false);
    expect(p.getAttribute("title")).toBe("again");
    expect(p.getAttribute("class")).toBe("base");
    bindings.attrs = {};
    await settle();
    expect(p.getAttribute("title")).toBe("static");
    p.click();
    expect(bindings.log).toEqual(["click"]);
  });

  it("a spread puts back what a binding before it in the tag set, as a client render does (TPL-24)", async () => {
    bindings.attrs = { title: "from spread" };
    const box = served(
      page(
        "ek-titled",
        18,
        '<b class="k">Ada</b><p title="from spread">x</p>',
        [
          { k: 0, a: [0], g: 0, f: 0 },
          { k: 3, a: [1], n: 0 },
        ],
        "b,p",
      ),
    );
    const p = box.querySelector("p")!;
    await resume(box);
    expect(box.querySelector("p")).toBe(p);
    bindings.attrs = {};
    await settle();
    expect(p.getAttribute("title")).toBe("first");
  });

  it("a spread lets go of what the server wrote for keys the first record no longer holds (TPL-24)", async () => {
    bindings.attrs = {};
    const box = served(page("ek-spread", 14, '<p class="base" title="from spread" data-a="1">x</p>', [], "p"));
    const p = box.querySelector("p")!;
    await resume(box);
    expect(box.querySelector("p")).toBe(p);
    expect(p.getAttribute("title")).toBe("static");
    expect(p.hasAttribute("data-a")).toBe(false);
    expect(p.getAttribute("class")).toBe("base");
  });

  it("keeps what the visitor chose before the wake: a select's options, a field's text, a checkbox, a select's value", async () => {
    const box = served(
      page(
        "ek-choices",
        15,
        '<select multiple><option value="a">A</option><option value="b" selected>B</option></select>',
        [{ k: 2, a: [0] }],
        "select,option,option",
      ),
    );
    const options = [...box.querySelector("select")!.options];
    options[0].selected = true;
    await resume(box);
    expect(options.map((o) => o.selected)).toEqual([true, true]);
    // What the model says next is written.
    bindings.picked = ["a"];
    await settle();
    expect(options.map((o) => o.selected)).toEqual([true, false]);

    const fields = served(
      page(
        "ek-field",
        19,
        '<input value="server"><input type="checkbox"><select><option value="" disabled>-</option><option value="a" selected>A</option><option value="b">B</option></select><select multiple><option>O</option></select>',
        [
          { k: 2, a: [0] },
          { k: 2, a: [1] },
          { k: 2, a: [2] },
          { k: 2, a: [3, 0] },
        ],
        "input,input,select,option,option,option,select,option",
      ),
    );
    const [text, check] = fields.querySelectorAll("input");
    const select = fields.querySelector("select")!;
    text.value = "typed";
    check.checked = true;
    select.value = "b";
    const option = fields.querySelector<HTMLOptionElement>("select[multiple] option")!;
    option.selected = true;
    await resume(fields);
    expect([text.value, check.checked, select.value, option.selected]).toEqual(["typed", true, "b", true]);
    Object.assign(bindings, { text: "model", on: false, pick: "a" });
    await settle();
    expect([text.value, check.checked, select.value]).toEqual(["model", false, "a"]);
  });

  it("leaves an element that is no field to its own properties, and keeps what a visitor typed in a spread's field", async () => {
    Object.assign(bindings, { text: "client" });
    const expando = served(page("ek-expando", 20, "<p>x</p>", [{ k: 2, a: [0] }], "p"));
    // A component's own property, with a value of its own before the host wakes: no field state the visitor could have changed.
    (expando.querySelector("p") as unknown as { value: string }).value = "";
    await resume(expando);
    expect((expando.querySelector("p") as unknown as { value: string }).value).toBe("client");
    const typed = served(page("ek-spread-field", 21, '<input value="server">', [], "input"));
    typed.querySelector("input")!.value = "typed";
    await resume(typed);
    expect(typed.querySelector("input")!.value).toBe("typed");
    bindings.text = "model";
    await settle();
    expect(typed.querySelector("input")!.value).toBe("model");
  });

  it("writes the model's value over an untouched field, as it did", async () => {
    Object.assign(bindings, { text: "client", on: true, pick: "b" });
    const fields = served(
      page(
        "ek-field",
        19,
        '<input value="server"><input type="checkbox"><select><option value="" disabled>-</option><option value="a">A</option><option value="b">B</option></select><select multiple><option>O</option></select>',
        [
          { k: 2, a: [0] },
          { k: 2, a: [1] },
          { k: 2, a: [2] },
          { k: 2, a: [3, 0] },
        ],
        "input,input,select,option,option,option,select,option",
      ),
    );
    await resume(fields);
    const [text, check] = fields.querySelectorAll("input");
    expect([text.value, check.checked, fields.querySelector("select")!.value]).toEqual(["client", true, "b"]);
    expect(fields.querySelector<HTMLOptionElement>("select[multiple] option")!.selected).toBe(true);
  });

  it("selectedValues keeps the select and its options, and follows the model", async () => {
    const box = served(
      page(
        "ek-choices",
        15,
        '<select multiple><option value="a">A</option><option value="b" selected>B</option></select>',
        [{ k: 2, a: [0] }],
        "select,option,option",
      ),
    );
    const select = box.querySelector("select")!;
    const options = [...select.options];
    await resume(box);
    expect(box.querySelector("select")).toBe(select);
    expect([...select.options]).toEqual(options);
    expect(options.map((o) => o.selected)).toEqual([false, true]);
    bindings.picked = ["a", "b"];
    await settle();
    expect(options.map((o) => o.selected)).toEqual([true, true]);
    bindings.picked = [];
    await settle();
    expect(options.map((o) => o.selected)).toEqual([false, false]);
  });

  it("a listener of the document is adopted in place, and hears the document once the host is up", async () => {
    const box = served(page("ek-global", 16, "<p>Ada</p>", [{ k: 0, a: [0], g: 0, f: 0 }], "p", ' wake="load"'));
    const p = box.querySelector("p")!;
    await resume(box);
    expect(box.querySelector("p")).toBe(p);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(bindings.log).toEqual(["key"]);
  });
});
