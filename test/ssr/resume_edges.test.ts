/** The resume writer beyond the doc's examples: text addressing, ranges, hosts it cannot describe, the development check and the wire rules. */
import { CSSStyleSheet as ServerSheet } from "../../src/ssr/dom/css.ts";
import { describe, it, expect } from "vitest";
import { createRef, html, render, repeat, unsafeHTML } from "../../src/template.ts";
import { spread } from "../../src/spread.ts";
import { LightSlots } from "../../src/slots.ts";
import { customElements } from "../../src/ssr/install.ts";
import { HTMLElement } from "../../src/ssr/dom/nodes.ts";
import { EVENTS, defineTables, fnv1a, wireProblem } from "../../src/resume/wire.ts";
import { checkResume } from "../../src/ssr/resume_check.ts";
import { createRenderer } from "../../src/ssr/render.ts";
import { body, define, resumed, tables, type ResumedOptions } from "./resume_fixtures.ts";

interface Edge {
  tags?: string[];
  /** The events the build's templates bind beyond the ten (`BuildTables.events`). */
  events?: string[];
  /** The ones of them some template binds with `.prevent` (`BuildTables.blocking`): all of them when left out. */
  blocking?: string[];

  resume?: ResumedOptions;
  attach?: Parameters<typeof define>[2];
  markup?: (tag: string) => string;
  /** Tags of the build besides the host's own. */
  extra?: string[];
}

let count = 0;

/** The script of a host the writer could not describe (its tag is the one defined last). */
const drawnAgain = (_: number, unlisted = false) => ({ v: 1, c: unlisted ? -1 : 0, s: -1, p: [] });

/** Defines a host of its own that draws `template`, renders a page with it and returns the page and its script. */
async function edge(template: (el: HTMLElement) => unknown, o: Edge = {}) {
  const tag = `ek-edge-${++count}`;
  define(tag, template, o.attach);
  const tables = defineTables({ v: 1, tags: o.tags ?? [tag, ...(o.extra ?? [])], events: o.events, blocking: o.blocking });
  const result = await resumed(o.markup?.(tag) ?? `<${tag}></${tag}>`, { tables, ...o.resume });
  const scripts = [...result.html.matchAll(/<script type="application\/earkeep\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  return { result, scripts, parts: scripts[0]?.p, html: body(result.html) };
}

describe("text parts", () => {
  it("count a newline once however the page wrote it (CR LF and a lone CR) (SSR-25)", async () => {
    const crlf = await edge(() => html`<p>${"a\r\nb"}${"x"}</p>`);
    expect(crlf.result.errors).toEqual([]);
    expect(crlf.html).toContain("a\r\nbx");
    expect(crlf.parts).toEqual([
      { k: 0, a: [0], g: 0, f: 0, l: 3 },
      { k: 0, a: [0], g: 0, f: 3 },
    ]);
    const cr = await edge(() => html`<p>${"a\rb"}${"x"}</p>`);
    expect(cr.result.errors).toEqual([]);
    expect(cr.parts[1].f).toBe(3);
  });

  it("survive the newline a parser drops after a <pre> start tag (SSR-25)", async () => {
    const pre = await edge(() => html`<pre>${"\nfoo"}</pre>`);
    expect(pre.result.errors).toEqual([]);
    expect(pre.html).toContain("<pre>\n\nfoo</pre>");
    expect(pre.parts).toEqual([{ k: 0, a: [0], g: 0, f: 0 }]);
    // An empty text before the newline does not hide it from the serializer.
    const empty = await edge(() => html`<pre>${""}${"\nfoo"}</pre>`);
    expect(empty.result.errors).toEqual([]);
    expect(empty.html).toContain("<pre>\n\nfoo</pre>");
  });

  it("count UTF-16 units, so a surrogate pair is two (SSR-25)", async () => {
    const pairs = await edge(() => html`<p>${"\u{1F600}"}${"é"}${"z"}</p>`);
    expect(pairs.result.errors).toEqual([]);
    expect(pairs.parts).toEqual([
      { k: 0, a: [0], g: 0, f: 0, l: 2 },
      { k: 0, a: [0], g: 0, f: 2, l: 1 },
      { k: 0, a: [0], g: 0, f: 3 },
    ]);
  });

  it("an empty value keeps its place: no length alone in its gap, length 0 between static text, and a null is an empty conditional", async () => {
    expect((await edge(() => html`<p>${""}</p>`)).parts).toEqual([{ k: 0, a: [0], g: 0, f: 0 }]);
    const between = await edge(() => html`<p>x${""}y</p>`);
    expect(between.result.errors).toEqual([]);
    expect(between.parts).toEqual([{ k: 0, a: [0], g: 0, f: 1, l: 0 }]);
    expect((await edge(() => html`<p>${null}</p>`)).parts).toEqual([{ k: 5, a: [0], r: 0, m: 0 }]);
  });

  it("after an element take the next gap, and before one the gap's own index", async () => {
    const after = await edge(() => html`<li><b>Pin</b> ${"n"}</li>`);
    expect(after.result.errors).toEqual([]);
    expect(after.parts).toEqual([{ k: 0, a: [0], g: 1, f: 1 }]);
    const before = await edge(() => html`<p>${"a"}<b>b</b></p>`);
    expect(before.result.errors).toEqual([]);
    expect(before.parts).toEqual([{ k: 0, a: [0], g: 0, f: 0 }]);
  });

  it("a host that draws a text, or nothing, has the text as its part or none", async () => {
    const text = await edge(() => "hello");
    expect(text.result.errors).toEqual([]);
    // The host's own markers enclose a root text: it has no part.
    expect(text.parts).toEqual([]);
    expect((await edge(() => null)).parts).toEqual([]);
  });
});

describe("ranges", () => {
  const files = ["a", "b"];

  it("write one width for items of the same width, and none for width 1 (SSR-25)", async () => {
    const wide = await edge(
      () =>
        html`<dl>${repeat(
          files,
          (k) => k,
          (k) => html`<dt>${k}</dt><dd>x</dd>`,
        )}</dl>`,
    );
    expect(wide.result.errors).toEqual([]);
    expect(wide.parts).toEqual([{ k: 4, a: [0], r: 0, m: 2, w: 2, y: [fnv1a("a"), fnv1a("b")], q: [{ k: 0, a: [0], g: 0, f: 0 }] }]);
    const plain = await edge(
      () =>
        html`<ul>${repeat(
          files,
          (k) => k,
          () => html`<li>x</li>`,
        )}</ul>`,
    );
    expect(plain.parts).toEqual([{ k: 4, a: [0], r: 0, m: 2, y: [fnv1a("a"), fnv1a("b")] }]);
  });

  it("write each item's own script when the items differ in their parts or their widths, and a part in the second element is reachable (SSR-25)", async () => {
    const mixed = await edge(
      () =>
        html`<dl>${repeat(
          files,
          (k) => k,
          (k) => (k === "a" ? html`<dt>${k}</dt><dd>${"x"}</dd>` : html`<dt>x</dt>`),
        )}</dl>`,
    );
    expect(mixed.result.errors).toEqual([]);
    expect(mixed.result.warnings).toEqual([]);
    expect(mixed.parts).toEqual([
      {
        k: 4,
        a: [0],
        r: 0,
        m: 3,
        y: [fnv1a("a"), fnv1a("b")],
        i: [
          {
            k: 5,
            r: 0,
            m: 2,
            q: [
              { k: 0, a: [0], g: 0, f: 0 },
              { k: 0, a: [1], g: 0, f: 0 },
            ],
          },
          { k: 5, r: 2, m: 1 },
        ],
      },
    ]);
    // The same parts, but widths that differ, stay compact.
    const widths = await edge(
      () =>
        html`<dl>${repeat(
          files,
          (k) => k,
          (k) => (k === "a" ? html`<dt>x</dt><dd>x</dd>` : html`<dt>x</dt>`),
        )}</dl>`,
    );
    expect(widths.parts[0].w).toEqual([2, 1]);
    expect(widths.parts[0].q).toBeUndefined();
  });

  it("write the items of a repeat that are not templates, and items with text at their edges, one by one (SSR-25)", async () => {
    const plain = await edge(
      () =>
        html`<ul><li></li>${repeat(
          files,
          (k) => k,
          (k) => k as never,
        )}</ul>`,
    );
    expect(plain.result.errors).toEqual([]);
    expect(plain.parts).toEqual([
      {
        k: 4,
        a: [0],
        r: 1,
        m: 0,
        l: 2,
        y: [fnv1a("a"), fnv1a("b")],
        i: [
          { k: 0, g: 1, f: 0, l: 1 },
          { k: 0, g: 1, f: 1 },
        ],
      },
    ]);
    const edges = await edge(
      () =>
        html`<p>${repeat(
          files,
          (k) => k,
          (k) => html`hi <b>${k}</b> tail`,
        )}</p>`,
    );
    expect(edges.result.errors).toEqual([]);
    expect(edges.parts).toEqual([
      {
        k: 4,
        a: [0],
        r: 0,
        m: 2,
        l: 5,
        y: [fnv1a("a"), fnv1a("b")],
        i: [
          { k: 5, r: 0, m: 1, l: 5, q: [{ k: 0, a: [0], g: 0, f: 0 }] },
          { k: 5, r: 1, f: 5, m: 1, l: 5, q: [{ k: 0, a: [0], g: 0, f: 0 }] },
        ],
      },
    ]);
  });

  it("an empty repeat is m 0, and a repeat can be all a host draws", async () => {
    expect(
      (
        await edge(
          () =>
            html`<ul>${repeat(
              [],
              (k) => k,
              () => html`<li>x</li>`,
            )}</ul>`,
        )
      ).parts,
    ).toEqual([{ k: 4, a: [0], r: 0, m: 0 }]);
    const root = await edge(() =>
      repeat(
        files,
        (k) => k,
        (k) => html`<li>${k}</li>`,
      ),
    );
    expect(root.result.errors).toEqual([]);
    // A root repeat has its items as the host's parts: the host's own markers are the repeat's.
    expect(root.parts).toEqual([
      { k: 5, a: [], r: 0, m: 1, q: [{ k: 0, a: [0], g: 0, f: 0 }] },
      { k: 5, a: [], r: 1, m: 1, q: [{ k: 0, a: [0], g: 0, f: 0 }] },
    ]);
    expect((await edge(() => ["a", "b"])).parts).toEqual([
      { k: 0, a: [], g: 0, f: 0, l: 1 },
      { k: 0, a: [], g: 0, f: 1 },
    ]);
    expect((await edge(() => unsafeHTML("<b>x</b>"))).parts).toEqual([]);
  });

  it("a conditional branch with no parts has no parts list, and the range starts after earlier elements", async () => {
    const branch = await edge(() => html`<section><i></i>${html`<div>x</div>`}</section>`);
    expect(branch.result.errors).toEqual([]);
    expect(branch.parts).toEqual([{ k: 5, a: [0], r: 1, m: 1 }]);
  });

  it("write keys that hash alike all the same: the browser reads no hash (SSR-25)", async () => {
    expect(fnv1a("k32728")).toBe(fnv1a("k261234"));
    const collide = await edge(
      () =>
        html`<ul>${repeat(
          ["k32728", "k261234"],
          (k) => k,
          (k) => html`<li>${k}</li>`,
        )}</ul>`,
    );
    expect(collide.result.errors).toEqual([]);
    expect(collide.result.warnings).toEqual([]);
    expect(collide.parts).toEqual([
      { k: 4, a: [0], r: 0, m: 2, y: [fnv1a("k32728"), fnv1a("k261234")], q: [{ k: 0, a: [0], g: 0, f: 0 }] },
    ]);
  });
});

describe("what a range may hold (SSR-25)", () => {
  it("a list is a part of its own, with an item for each entry: text, a template, nothing and a list", async () => {
    const list = await edge(() => html`<p>${["a", html`<b>${"x"}</b>`, null, ["c", "d"]]}</p>`);
    expect(list.result.errors).toEqual([]);
    expect(list.result.warnings).toEqual([]);
    expect(list.parts).toEqual([
      {
        k: 6,
        a: [0],
        r: 0,
        m: 1,
        l: 2,
        i: [
          { k: 0, g: 0, f: 0 },
          { k: 5, r: 0, f: 1, m: 1, q: [{ k: 0, a: [0], g: 0, f: 0 }] },
          { k: 5, r: 1, m: 0 },
          {
            k: 6,
            r: 1,
            m: 0,
            l: 2,
            i: [
              { k: 0, g: 1, f: 0, l: 1 },
              { k: 0, g: 1, f: 1 },
            ],
          },
        ],
      },
    ]);
    expect((await edge(() => html`<p>${[]}</p>`)).parts).toEqual([{ k: 6, a: [0], r: 0, m: 0 }]);
  });

  it("unsafe markup and a node are a range of their own, whatever they hold", async () => {
    const markup = await edge(() => html`<p>x${unsafeHTML("<b>y</b>z")}</p>`);
    expect(markup.result.errors).toEqual([]);
    expect(markup.parts).toEqual([{ k: 7, a: [0], r: 0, f: 1, m: 1, l: 1 }]);
    const node = await edge(() => html`<p>${document.createElement("b")}</p>`);
    expect(node.result.errors).toEqual([]);
    expect(node.parts).toEqual([{ k: 7, a: [0], r: 0, m: 1 }]);
  });

  it("a branch or an item may begin and end with text, and the text at its edges counts from where the range starts", async () => {
    const branch = await edge(() => html`<p>pre ${html`hi <b>${"x"}</b> tail`}!</p>`);
    expect(branch.result.errors).toEqual([]);
    expect(branch.parts).toEqual([{ k: 5, a: [0], r: 0, f: 4, m: 1, l: 5, q: [{ k: 0, a: [0], g: 0, f: 0 }] }]);
    // A text part at the top of the branch counts from the start of the range, in its first gap.
    const top = await edge(() => html`<p>pre ${html`hi ${"x"}<b></b>`}</p>`);
    expect(top.result.errors).toEqual([]);
    expect(top.parts).toEqual([{ k: 5, a: [0], r: 0, f: 4, m: 1, q: [{ k: 0, a: [], g: 0, f: 3 }] }]);
    // And one further on, in a gap of its own, from where that gap starts.
    const later = await edge(() => html`<p>pre ${html`<b></b>${"x"} tail`}</p>`);
    expect(later.result.errors).toEqual([]);
    expect(later.parts).toEqual([{ k: 5, a: [0], r: 0, f: 4, m: 1, l: 6, q: [{ k: 0, a: [], g: 1, f: 0, l: 1 }] }]);
    const only = await edge(() => html`<p>${html`hello ${"x"}`}</p>`);
    expect(only.result.errors).toEqual([]);
    expect(only.parts).toEqual([{ k: 5, a: [0], r: 0, m: 0, l: 7, q: [{ k: 0, a: [], g: 0, f: 6 }] }]);
  });

  it("a comment of the template is a unit, in a branch, an item and beside a text part", async () => {
    const branch = await edge(() => html`<p>${html`<b></b><!-- c --><b>${"x"}</b>`}</p>`);
    expect(branch.result.errors).toEqual([]);
    expect(branch.parts).toEqual([{ k: 5, a: [0], r: 0, m: 2, q: [{ k: 0, a: [1], g: 0, f: 0 }] }]);
    const follows = await edge(() => html`<p>${"a"}<!-- c -->${"b"}</p>`);
    expect(follows.result.errors).toEqual([]);
    expect(follows.parts).toEqual([
      { k: 0, a: [0], g: 0, f: 0, l: 1 },
      { k: 0, a: [0], g: 0, f: 2 },
    ]);
  });

  it("an item's part in its second element is reached from the first (SSR-25)", async () => {
    const dl = await edge(
      () =>
        html`<dl>${repeat(
          ["a"],
          (k) => k,
          (k) => html`<dt>x</dt><dd>${k}</dd>`,
        )}</dl>`,
    );
    expect(dl.result.errors).toEqual([]);
    expect(dl.parts).toEqual([{ k: 4, a: [0], r: 0, m: 1, w: 2, y: [fnv1a("a")], q: [{ k: 0, a: [1], g: 0, f: 0 }] }]);
  });

  it("a repeat that starts mid-gap inside a branch stays compact, and the branch's offset is the first item's", async () => {
    const r = await edge(
      () =>
        html`<p>pre ${html`${repeat(
          ["a", "b"],
          (k) => k,
          (k) => html`<b>${k}</b>`,
        )}`}</p>`,
    );
    expect(r.result.errors).toEqual([]);
    expect(r.parts).toEqual([
      {
        k: 5,
        a: [0],
        r: 0,
        f: 4,
        m: 2,
        q: [{ k: 4, a: [], r: 0, m: 2, y: [fnv1a("a"), fnv1a("b")], q: [{ k: 0, a: [0], g: 0, f: 0 }] }],
      },
    ]);
  });

  it("unsafe markup that the parser would rearrange where it stands is not resumable", async () => {
    const r = await edge(() => html`<p>${unsafeHTML("<div>x</div>")}</p>`);
    expect(r.result.warnings).toEqual([`<ek-edge-${count}> is not resumable: unsafe markup that the page's parser would rearrange`]);
  });

  it("unsafe markup in a table cell or a table body stays where the page parser keeps it (SSR-25)", async () => {
    const cell = await edge(() => html`<table><tbody><tr><td>${unsafeHTML("<b>x</b>")}</td></tr></tbody></table>`);
    expect(cell.result.errors).toEqual([]);
    expect(cell.result.warnings).toEqual([]);
    expect(cell.parts).toEqual([{ k: 7, a: [0, 0, 0, 0], r: 0, m: 1 }]);
    const body = await edge(() => html`<table><tbody>${unsafeHTML("<tr><td>x</td></tr>")}</tbody></table>`);
    expect(body.result.errors).toEqual([]);
    expect(body.result.warnings).toEqual([]);
    expect(body.parts).toEqual([{ k: 7, a: [0, 0], r: 0, m: 1 }]);
  });

  it("unsafe markup a parser rearranges through an ancestor is not resumable either (SSR-26)", async () => {
    const r = await edge(() => html`<p><span>${unsafeHTML("<div>x</div>")}</span></p>`);
    expect(r.result.warnings).toEqual([`<ek-edge-${count}> is not resumable: unsafe markup that the page's parser would rearrange`]);
  });

  it("unsafe markup directly in a shadow root is checked too, (SSR-25)", async () => {
    const attach: Edge["attach"] = (el) => el.attachShadow({ mode: "open" });
    const root = await edge(() => html`${unsafeHTML("<b>x</b>")}`, { attach });
    expect(root.result.errors).toEqual([]);
    expect(root.result.warnings).toEqual([]);
  });

  it("unsafe markup in a shadow root is parsed as a template's content, with the ancestors it has (SSR-25)", async () => {
    const attach: Edge["attach"] = (el) => el.attachShadow({ mode: "open" });
    const fine = await edge(() => html`<p>${unsafeHTML("<b>x</b>")}</p>`, { attach });
    expect(fine.result.warnings).toEqual([]);
    const moved = await edge(() => html`<p>${unsafeHTML("<div>x</div>")}</p>`, { attach });
    expect(moved.result.warnings).toEqual([`<ek-edge-${count}> is not resumable: unsafe markup that the page's parser would rearrange`]);
  });

  it("unsafe markup that holds a comment like a marker is not resumable (SSR-26)", async () => {
    const r = await edge(() => html`<p>${unsafeHTML("a<!--[-->b")}</p>`);
    expect(r.result.warnings).toEqual([`<ek-edge-${count}> is not resumable: unsafe markup holds a comment that reads as a marker`]);
  });

  it("a carriage return that a parser joins to a newline in the next text is not resumable (SSR-26)", async () => {
    const r = await edge(() => html`<p>${"a\r"}${"\nb"}</p>`);
    expect(r.result.warnings).toEqual([`<ek-edge-${count}> is not resumable: a text ends in a carriage return that a newline follows`]);
    const between = await edge(() => html`<p>${"a\r"}${""}${"\nb"}</p>`);
    expect(between.result.warnings).toHaveLength(1);
    const edgeOfMarkup = await edge(() => html`<p>${"a\r"}${unsafeHTML("\nb")}</p>`);
    expect(edgeOfMarkup.result.warnings).toHaveLength(1);
    const lone = await edge(() => html`<p>${"a\r"}${"b"}</p>`);
    expect(lone.result.warnings).toEqual([]);
    const after = await edge(() => html`<p>${"a"}${"\r"}</p>`);
    expect(after.result.warnings).toEqual([]);
  });

  it("a NUL is written as U+FFFD, as long as it was (SSR-25)", async () => {
    const nul = await edge(() => html`<p>${"a\0b"}</p>`);
    expect(nul.result.errors).toEqual([]);
    expect(nul.html).toContain("a\uFFFDb");
    expect(nul.parts).toEqual([{ k: 0, a: [0], g: 0, f: 0 }]);
  });
});

describe("bindings", () => {
  it("attributes, booleans and properties by position alone, and events in the event list", async () => {
    const kinds = await edge(
      () => html`<input ?disabled=${true} .value=${"v"} class=${"c"} @change=${() => {}} @keyup.prevent=${() => {}}>`,
    );
    expect(kinds.result.errors).toEqual([]);
    expect(kinds.parts).toEqual([
      { k: 1, a: [0] },
      { k: 2, a: [0] },
      { k: 1, a: [0] },
      { k: 3, a: [0], n: EVENTS.indexOf("change") },
      { k: 3, a: [0], n: EVENTS.indexOf("keyup"), e: 1 },
    ]);
  });

  /** A host that stays asleep and is described: a real script, and no wake attribute. */
  const asleep = (r: Awaited<ReturnType<typeof edge>>) => {
    expect(r.result.errors).toEqual([]);
    expect(r.result.warnings).toEqual([]);
    expect(r.html).toMatch(/^<ek-edge-\d+>/);
    expect(r.scripts[0].s).not.toBe(-1);
  };
  const awakeOnLoad = (r: Awaited<ReturnType<typeof edge>>) => {
    expect(r.result.errors).toEqual([]);
    expect(r.result.warnings).toEqual([]);
    expect(r.html).toMatch(/^<ek-edge-\d+ wake="load">/);
    expect(r.scripts[0].s).not.toBe(-1);
  };
  const click = EVENTS.indexOf("click");

  it("a ref is described with no part of its own: the browser finds it by the template (BLD-18)", async () => {
    const r = await edge(() => html`<p ref=${createRef()}>x</p>`);
    asleep(r);
    expect(r.parts).toEqual([]);
  });

  it("a spread is described with a part for each listener of its record, and none for the rest (BLD-18)", async () => {
    const r = await edge(
      () => html`<p ${spread({ "data-x": "1", ".title": "t", "?hidden": false, "@click": () => {}, "@keydown.prevent": () => {} })}>x</p>`,
    );
    asleep(r);
    expect(r.parts).toEqual([
      { k: 3, a: [0], n: click },
      { k: 3, a: [0], n: EVENTS.indexOf("keydown"), e: 1 },
    ]);
    const none = await edge(() => html`<p ${spread({ "data-x": "1" })}>x</p>`);
    asleep(none);
    expect(none.parts).toEqual([]);
  });

  it("a spread's listener of a type the bootstrap does not hear wakes the host on load (BLD-18)", async () => {
    const r = await edge(() => html`<p ${spread({ "@dblclick": () => {} })}>x</p>`);
    awakeOnLoad(r);
    expect(r.parts).toEqual([]);
  });

  it("SSR-30: an event the build lists is heard after the ten, and its host sleeps (BLD-18)", async () => {
    const events = ["dblclick", "pick", "wheel"];
    const r = await edge(() => html`<p @dblclick=${() => {}} @pick.prevent=${() => {}} @wheel=${() => {}}>x</p>`, { events });
    asleep(r);
    expect(r.parts).toEqual([
      { k: 3, a: [0], n: EVENTS.length },
      { k: 3, a: [0], n: EVENTS.length + 1, e: 1 },
      { k: 3, a: [0], n: EVENTS.length + 2 },
    ]);
    // A type the list does not name, a spread's among them, still wakes on load; one it names does not.
    awakeOnLoad(await edge(() => html`<p ${spread({ "@dblclick": () => {} })}>x</p>`));
    const listed = await edge(() => html`<p ${spread({ "@pick": () => {} })}>x</p>`, { events });
    asleep(listed);
    expect(listed.parts).toEqual([{ k: 3, a: [0], n: EVENTS.length + 1 }]);
  });

  it("SSR-30: a listed event that stops at a shadow root, or never reaches the window, is heard where it is (BLD-18)", async () => {
    const events = ["load", "loadedmetadata", "slotchange", "toggle"];
    const shadow = (el: HTMLElement) => el.attachShadow({ mode: "open" });
    asleep(await edge(() => html`<img @load=${() => {}}>`, { events }));
    asleep(await edge(() => html`<details @toggle=${() => {}}>x</details>`, { attach: shadow, events }));
    asleep(await edge(() => html`<slot @slotchange=${() => {}}></slot>`, { attach: shadow, events }));
    asleep(await edge(() => html`<video @loadedmetadata=${() => {}}></video>`, { attach: shadow, events }));
  });

  it("a spread's .prevent inside a repeat is listed by its path, for each item (BLD-18)", async () => {
    const r = await edge(
      () =>
        html`<ul>${repeat(
          ["a", "b"],
          (k) => k,
          (k) => html`<li ${spread({ "@click.prevent": () => {} })}>${k}</li>`,
        )}</ul>`,
    );
    asleep(r);
    expect(r.parts[0].q).toEqual([
      { k: 3, a: [0], n: click, e: 1 },
      { k: 0, a: [0], g: 0, f: 0 },
    ]);
    expect(r.parts.slice(1)).toEqual([
      { k: 3, a: [0, 0], n: click, e: 1 },
      { k: 3, a: [0, 1], n: click, e: 1 },
    ]);
  });

  it("selectedValues of a multiple select is a property part (BLD-18)", async () => {
    const r = await edge(
      () => html`<select multiple .selectedValues=${["b"]}><option value="a">a</option><option value="b">b</option></select>`,
    );
    asleep(r);
    expect(r.parts).toEqual([{ k: 2, a: [0] }]);
    expect(r.html).toContain('<option value="b" selected');
  });

  it("a listener of the document or the window is listed on the host's record, apart from the parts, and the host sleeps (BLD-18)", async () => {
    // keydown is one of the ten; a window's listener says so with w.
    const doc = await edge(() => html`<p @document:keydown=${() => {}}>${"x"}</p>`);
    asleep(doc);
    expect(doc.parts).toEqual([{ k: 0, a: [0], g: 0, f: 0 }]);
    expect(doc.scripts[0].d).toEqual([{ n: EVENTS.indexOf("keydown") }]);
    // Not in t: no event has the host on its path, and t is for the hosts an event reaches through the tree.
    expect(doc.scripts[0].t).toBeUndefined();
    const win = await edge(() => html`<p @window:resize=${() => {}}>x</p>`, { events: ["resize"] });
    asleep(win);
    expect(win.parts).toEqual([]);
    expect(win.scripts[0].d).toEqual([{ n: EVENTS.length, w: 1 }]);
    expect(win.scripts[0].t).toBeUndefined();
    // Both, and an element's own listener of the same event: three records of their own, in the order of the template.
    const both = await edge(() => html`<p @click=${() => {}} @window:click=${() => {}} @document:click=${() => {}}>x</p>`);
    asleep(both);
    expect(both.parts).toEqual([{ k: 3, a: [0], n: click }]);
    expect(both.scripts[0].d).toEqual([{ n: click, w: 1 }, { n: click }]);
  });

  it("a global listener in each item of a repeat is one entry, and one in a branch that is not drawn is none (BLD-18)", async () => {
    const r = await edge(
      () =>
        html`<ul>${repeat(
          [1, 2, 3],
          (i) => i,
          (i) => html`<li @document:keyup=${() => {}}>${i}</li>`,
        )}</ul>${false ? html`<b @window:keydown=${() => {}}></b>` : null}`,
    );
    asleep(r);
    expect(r.scripts[0].d).toEqual([{ n: EVENTS.indexOf("keyup") }]);
  });

  it("a global listener the bootstrap cannot hear gives its host wake=load: an event no template lists, a .stop, a .prevent with .self, a .prevent on an event not listed as blocking (BLD-18)", async () => {
    awakeOnLoad(await edge(() => html`<p @window:resize=${() => {}}>x</p>`));
    awakeOnLoad(await edge(() => html`<p @document:click.stop=${() => {}}>x</p>`));
    awakeOnLoad(await edge(() => html`<p @document:click.prevent.self=${() => {}}>x</p>`));
    const unblocked = await edge(() => html`<p @window:wheel.prevent=${() => {}}>x</p>`, { events: ["wheel"], blocking: [] });
    awakeOnLoad(unblocked);
    expect(unblocked.scripts[0].d).toBeUndefined();
    // One of them that wakes on load does not take the others from the record.
    const mixed = await edge(() => html`<p @document:click.stop=${() => {}} @document:keyup=${() => {}}>x</p>`);
    awakeOnLoad(mixed);
    expect(mixed.scripts[0].d).toEqual([{ n: EVENTS.indexOf("keyup") }]);
  });

  it("a global .prevent is e 1 and sleeps when the build lists the event as blocking; .self, .capture and .passive alone sleep too, a capture one says so with c (BLD-18)", async () => {
    const wheel = await edge(() => html`<p @window:wheel.prevent=${() => {}}>x</p>`, { events: ["wheel"] });
    asleep(wheel);
    expect(wheel.scripts[0].d).toEqual([{ n: EVENTS.length, w: 1, e: 1 }]);
    const key = await edge(() => html`<p @document:keydown.prevent.capture=${() => {}}>x</p>`);
    asleep(key);
    expect(key.scripts[0].d).toEqual([{ n: EVENTS.indexOf("keydown"), e: 1, c: 1 }]);
    const others = await edge(
      () => html`<p @document:click.self=${() => {}} @document:keyup.capture=${() => {}} @window:keydown.passive=${() => {}}>x</p>`,
    );
    asleep(others);
    expect(others.scripts[0].d).toEqual([{ n: click }, { n: EVENTS.indexOf("keyup"), c: 1 }, { n: EVENTS.indexOf("keydown"), w: 1 }]);
  });

  it("every modifier of an event the bootstrap hears keeps the host asleep, and .prevent is the only one the script says (BLD-18)", async () => {
    const part = { k: 3, a: [0], n: click };
    const cases: [string, () => unknown, object][] = [
      ["self", () => html`<p @click.self=${() => {}}>x</p>`, part],
      ["capture", () => html`<p @click.capture=${() => {}}>x</p>`, part],
      ["passive", () => html`<p @click.passive=${() => {}}>x</p>`, part],
      ["prevent and capture", () => html`<p @click.prevent.capture=${() => {}}>x</p>`, { ...part, e: 1 }],
    ];
    for (const [, template, expected] of cases) {
      const r = await edge(template);
      asleep(r);
      expect(r.parts).toEqual([expected]);
    }
  });

  it("a .stop, and a .prevent with .self, are bits of the part's e: the host sleeps (BLD-18)", async () => {
    const part = (e: number) => [{ k: 3, a: [0], n: click, e }];
    const cases: [() => unknown, number][] = [
      [() => html`<button @click.stop=${() => {}}>x</button>`, 2],
      [() => html`<button @click.prevent.stop=${() => {}}>x</button>`, 3],
      [() => html`<p ${spread({ "@click.stop": () => {} })}>x</p>`, 2],
      [() => html`<div @click.self.prevent=${() => {}}><a href="#x">x</a></div>`, 5],
      [() => html`<div @click.stop.self=${() => {}}><a href="#x">x</a></div>`, 6],
    ];
    for (const [template, e] of cases) {
      const r = await edge(template);
      asleep(r);
      expect(r.parts).toEqual(part(e));
    }
    // A .self alone decides nothing before the code loads.
    const self = await edge(() => html`<div @click.self=${() => {}}>x</div>`);
    expect(self.parts).toEqual([{ k: 3, a: [0], n: click }]);
  });

  it("a .stop inside a repeat is listed by its path, like a .prevent (BLD-18)", async () => {
    const r = await edge(
      () =>
        html`<ul>${repeat(
          ["a", "b"],
          (k) => k,
          (k) => html`<li><button @click.stop=${() => {}}>${k}</button></li>`,
        )}</ul>`,
    );
    asleep(r);
    expect(r.parts.slice(1)).toEqual([
      { k: 3, a: [0, 0, 0], n: click, e: 2 },
      { k: 3, a: [0, 1, 0], n: click, e: 2 },
    ]);
  });

  it("a .prevent on a wheel or a touch is a part like any: the bootstrap's listeners are not passive (BLD-18)", async () => {
    const events = ["touchmove", "touchstart", "wheel"];
    for (const [i, template] of [
      () => html`<p @touchmove.prevent=${() => {}}>x</p>`,
      () => html`<p @touchstart.prevent=${() => {}}>x</p>`,
      () => html`<p @wheel.prevent=${() => {}}>x</p>`,
    ].entries()) {
      const r = await edge(template, { events });
      asleep(r);
      expect(r.parts).toEqual([{ k: 3, a: [0], n: EVENTS.length + i, e: 1 }]);
    }
    // Not in the build's list: it wakes on load.
    awakeOnLoad(await edge(() => html`<p @wheel.prevent=${() => {}}>x</p>`));
  });

  it("SSR-30: a .prevent on an event of the build's own that no template binds so (a spread's) wakes on load: its listener is passive (BLD-18)", async () => {
    const events = ["pick", "wheel"];
    const bound = await edge(() => html`<p @wheel.prevent=${() => {}}>x</p>`, { events, blocking: ["wheel"] });
    asleep(bound);
    expect(bound.parts).toEqual([{ k: 3, a: [0], n: EVENTS.length + 1, e: 1 }]);
    const spread_ = await edge(() => html`<p ${spread({ "@wheel.prevent": () => {} })}>x</p>`, { events, blocking: [] });
    awakeOnLoad(spread_);
    // Without .prevent the passive one is enough.
    const plain = await edge(() => html`<p ${spread({ "@wheel": () => {} })}>x</p>`, { events, blocking: [] });
    asleep(plain);
    expect(plain.parts).toEqual([{ k: 3, a: [0], n: EVENTS.length + 1 }]);
    // The ten are never passive.
    asleep(await edge(() => html`<p @click.prevent=${() => {}}>x</p>`, { events, blocking: [] }));
  });

  it("SSR-30: a host lists the events of the build's own it binds anywhere, ranges included, and none of the ten (t)", async () => {
    const events = ["dblclick", "pick", "wheel"];
    const r = await edge(
      () =>
        html`<p @pick=${() => {}} @click=${() => {}}>x</p>${repeat(
          [1, 2],
          (n) => n,
          () => html`<b @wheel=${() => {}} @pick=${() => {}}>y</b>`,
        )}`,
      { events },
    );
    expect(r.scripts[0].t).toEqual([EVENTS.length + 1, EVENTS.length + 2]);
    expect(wireProblem(r.scripts[0])).toBeNull();
    const ten = await edge(() => html`<p @click=${() => {}}>x</p>`, { events });
    expect(ten.scripts[0]).not.toHaveProperty("t");
  });

  it("an event that stops at a shadow root sleeps when the root is one of a described host, and wakes on load in a root no host of ours drew into (BLD-18)", async () => {
    const shadow = (el: HTMLElement) => el.attachShadow({ mode: "open" });
    for (const template of [() => html`<input @change=${() => {}}>`, () => html`<form @submit.prevent=${() => {}}></form>`]) {
      const r = await edge(template, { attach: shadow });
      asleep(r);
    }
    const composed = await edge(() => html`<button @click=${() => {}}>x</button>`, { attach: shadow });
    expect(composed.html).toMatch(/^<ek-edge-\d+>/);
    asleep(await edge(() => html`<input @change=${() => {}}>`));
    // A root no host of ours drew into (an element of the page's own) has no listener of the bootstrap's.
    define("ek-edge-leaf", () => html`<input @change=${() => {}}>`);
    customElements.define(
      "ek-edge-plain",
      class extends HTMLElement {
        connectedCallback() {
          this.attachShadow({ mode: "open" }).appendChild(this.ownerDocument!.createElement("ek-edge-leaf"));
        }
      },
    );
    const plain = await resumed("<ek-edge-plain></ek-edge-plain>", { tables: defineTables({ v: 1, tags: ["ek-edge-leaf"] }) });
    expect(plain.errors).toEqual([]);
    expect(plain.html).toContain('<ek-edge-leaf wake="load">');
    // The light children of a host inside a root are heard at that root too.
    define("ek-edge-in", () => html`<input @change=${() => {}}>`);
    define("ek-edge-out", () => html`<ek-edge-in></ek-edge-in>`, shadow);
    const nested = await resumed("<ek-edge-out></ek-edge-out>", { tables: defineTables({ v: 1, tags: ["ek-edge-in", "ek-edge-out"] }) });
    expect(nested.errors).toEqual([]);
    expect(nested.html).not.toContain("wake=");
  });
});

describe("hosts the writer cannot describe get no script and a warning, and the page stays clean", () => {
  const stale = async (template: () => unknown, reason: string, o: Edge = {}) => {
    const r = await edge(template, o);
    // A script that marks the host stale, and wake="load": the browser draws it again, as the page loads (SSR-26).
    expect(r.scripts).toEqual([drawnAgain(count, o.tags?.length === 0)]);
    expect(r.html).toMatch(/^<ek-edge-\d+ wake="load">/);
    expect(r.html).not.toMatch(/<!--[[\]]-->/);
    expect(r.result.errors).toEqual([]);
    expect(r.result.warnings).toEqual([`<ek-edge-${count}> is not resumable: ${reason}`]);
  };

  it("a tag the build does not list", () => stale(() => html`<p>x</p>`, "its tag is not in the tag table", { tags: [] }));
});

describe("rows written directly in a table (BLD-16)", () => {
  const rows = (keys: string[]) =>
    repeat(
      keys,
      (k) => k,
      (k) => html`<tr><td>${k}</td></tr>`,
    );

  it("are put in a <tbody>, as a parser would, and the range says so (b)", async () => {
    const r = await edge(() => html`<table>${rows(["a", "b"])}</table>`);
    expect(r.result.errors).toEqual([]);
    expect(r.html).toContain("<table><tbody><tr><td>a</td></tr><tr><td>b</td></tr></tbody></table>");
    expect(r.parts).toMatchObject([{ k: 4, a: [0, 0], b: 1, r: 0, m: 2 }]);
  });

  it("are a tbody for each run: rows, a <tfoot>, rows", async () => {
    const r = await edge(() => html`<table>${rows(["a"])}<tfoot><tr><td>t</td></tr></tfoot>${rows(["b"])}</table>`);
    expect(r.result.errors).toEqual([]);
    expect(r.html).toContain(
      "<table><tbody><tr><td>a</td></tr></tbody><tfoot><tr><td>t</td></tr></tfoot><tbody><tr><td>b</td></tr></tbody></table>",
    );
    expect(r.parts).toMatchObject([
      { k: 4, a: [0, 0], b: 1, m: 1 },
      { k: 4, a: [0, 2], b: 1, m: 1 },
    ]);
  });

  it("beside static table parts (markers, not a sole part) and in a list are described in the tbody too, an item without its own b", async () => {
    const beside = await edge(() => html`<table><thead><tr><th>h</th></tr></thead>${rows(["a"])}</table>`);
    expect(beside.result.errors).toEqual([]);
    expect(beside.html).toContain("</thead><tbody><tr><td>a</td></tr></tbody></table>");
    expect(beside.parts).toMatchObject([{ k: 4, a: [0, 1], b: 1 }]);
    const list = await edge(() => html`<table>${[html`<tr><td>1</td></tr>`, html`<tr><td>2</td></tr><tr><td>3</td></tr>`]}</table>`);
    expect(list.result.errors).toEqual([]);
    expect(list.parts).toHaveLength(1);
    expect(list.parts[0]).toMatchObject({ k: 6, b: 1 });
    expect(list.parts[0].i.some((item: object) => "b" in item)).toBe(false);
  });

  it("keep out the ends of ranges that cross the run: a <thead> or a <tfoot> a part wrote beside the rows", async () => {
    const thead = await edge(() => html`<table>${html`<thead><tr><th>h</th></tr></thead>`}${rows(["a"])}</table>`);
    expect(thead.result.errors).toEqual([]);
    expect(thead.html).toContain("</thead><tbody><tr><td>a</td></tr></tbody></table>");
    const tfoot = await edge(() => html`<table>${rows(["a"])}${html`<tfoot><tr><td>f</td></tr></tfoot>`}</table>`);
    expect(tfoot.result.errors).toEqual([]);
    expect(tfoot.html).toContain("</tr></tbody><tfoot>");
    // Rows and a footer in one list: the range crosses the run, so the rows stay as the template wrote them.
    const crossing = await edge(
      () => html`<table><caption>c</caption>${[html`<tr><td>1</td></tr>`, html`<tfoot><tr><td>f</td></tr></tfoot>`]}</table>`,
    );
    // The parser makes a tbody there that the template did not: the check of SSR-27 says so, and does not crash.
    expect(crossing.result.errors).toEqual([expect.stringMatching(/signature is not the parsed tree/)]);
  });

  it("take in the empty ranges and the blank text before the first row, and leave other text where it is", async () => {
    const before = await edge(() => html`<table>${null}${" "}${rows(["a"])}</table>`);
    expect(before.result.errors).toEqual([]);
    expect(before.html).toContain("<table><tbody> <tr><td>a</td></tr></tbody></table>");
    const text = await edge(() => html`<table>${"x"}${rows(["a"])}</table>`);
    // A parser puts text in a table before it: the check of SSR-27 fails the render, as BLD-16 says.
    expect(text.result.errors).toEqual([expect.stringMatching(/does not hold "x"/)]);
  });

  it("are left alone when there are none: an empty range stays in the table", async () => {
    const r = await edge(() => html`<table><thead><tr><th>h</th></tr></thead>${rows([])}</table>`);
    expect(r.result.errors).toEqual([]);
    expect(r.html).not.toContain("<tbody>");
    expect(r.parts).toHaveLength(1);
    expect(r.parts[0]).not.toHaveProperty("b");
  });
});

describe("a closed shadow root (SSR-26)", () => {
  const closed = (el: HTMLElement) => el.attachShadow({ mode: "closed" });

  it("holds its parts under o, from the root, and wakes on load, with the hosts inside it; the signature is of the light children", async () => {
    define("ek-closed-inner", () => html`<b>${"y"}</b>`);
    const r = await edge(() => html`<p>${"x"}</p><ek-closed-inner></ek-closed-inner>`, {
      attach: closed,
      extra: ["ek-closed-inner"],
      markup: (tag) => `<${tag}><i>light</i></${tag}>`,
    });
    expect(r.result.errors).toEqual([]);
    expect(r.result.warnings).toEqual([]);
    const [inner, outer] = r.scripts;
    expect(outer).toMatchObject({ s: fnv1a("i"), p: [], o: [{ k: 0, a: [0], g: 0, f: 0 }] });
    expect(wireProblem(outer)).toBeNull();
    // The hosts inside the root are read by the element that owns it: they wake on load too.
    expect(inner).toMatchObject({ p: [{ k: 0, a: [0], g: 0, f: 0 }] });
    expect(r.html).toMatch(/^<ek-edge-\d+ wake="load"><template shadowrootmode="closed">/);
    expect(r.html).toContain('<ek-closed-inner wake="load">');
  });

  it("counts no style of its own in a path: the element removes them before it binds its parts", async () => {
    const sheeted = (el: HTMLElement) => {
      const root = el.attachShadow({ mode: "closed" });
      const sheet = new ServerSheet();
      sheet.replaceSync("p{margin:0}");
      root.adoptedStyleSheets = [sheet] as never;
      return root;
    };
    const r = await edge(() => html`<p>${"x"}</p>`, { attach: sheeted });
    expect(r.html).toContain("<style");
    expect(r.result.errors).toEqual([]);
    expect(r.scripts[0].o).toEqual([{ k: 0, a: [0], g: 0, f: 0 }]);
  });

  it("keeps only the parts that mark the drawing, and none of the host's events", async () => {
    const r = await edge(
      () =>
        html`<button @click=${() => {}}>${"x"}</button>${repeat(
          ["a"],
          (k) => k,
          (k) => html`<i>${k}</i>`,
        )}`,
      { attach: closed },
    );
    expect(r.result.errors).toEqual([]);
    expect(r.scripts[0].p).toEqual([]);
    expect(r.scripts[0].o.map((part: { k: number }) => part.k)).toEqual([0, 4]);
    expect(r.scripts[0]).not.toHaveProperty("t");
  });
});

describe("a prevented default inside a repeat or a conditional (BLD-18)", () => {
  it("is listed by its path from the host, for each item, among the host's own parts", async () => {
    const r = await edge(
      () =>
        html`<ul>${repeat(
          ["a", "b"],
          (k) => k,
          (k) => html`<li><a href="#x" @click.prevent=${() => {}}>${k}</a></li>`,
        )}</ul>`,
    );
    expect(r.result.errors).toEqual([]);
    expect(r.result.warnings).toEqual([]);
    const click = EVENTS.indexOf("click");
    const flags = r.parts.filter((part: { e?: number }) => part.e);
    expect(flags).toEqual([
      { k: 3, a: [0, 0, 0], n: click, e: 1 },
      { k: 3, a: [0, 1, 0], n: click, e: 1 },
    ]);
    // The items keep their own parts, written once.
    expect(r.parts[0].q).toBeDefined();
  });

  const click = EVENTS.indexOf("click");
  it("is listed for a conditional's branch, whatever other modifier it has but .stop and .self (the host stays asleep)", async () => {
    const r = await edge(() => html`<p>${html`<a href="#x" @submit.prevent=${() => {}}>x</a>`}</p>`);
    expect(r.result.warnings).toEqual([]);
    expect(r.parts.filter((part: { e?: number }) => part.e)).toEqual([{ k: 3, a: [0, 0], n: EVENTS.indexOf("submit"), e: 1 }]);
    const capture = await edge(() => html`<p>${html`<a href="#x" @click.prevent.capture=${() => {}}>x</a>`}</p>`);
    expect(capture.parts.filter((part: { e?: number }) => part.e)).toEqual([{ k: 3, a: [0, 0], n: click, e: 1 }]);
    expect(capture.html).toMatch(/^<ek-edge-\d+>/);
  });
});

describe("a host the writer cannot describe, given children by its parent (SSR-26)", () => {
  let n = 0;
  /** A light-DOM host that takes its children as its content, as an element does, and draws its own template. The tests leave
   * its tag out of the build's tables, so that it is not described. */
  function wrap(template: () => unknown, named?: string) {
    const tag = named ?? `ek-wrap-${++n}`;
    customElements.define(
      tag,
      class extends HTMLElement {
        connectedCallback() {
          new LightSlots(this as never);
          render(template(), this as never, { host: this });
        }
      },
    );
    return tag;
  }
  const tablesFor = (...tags: string[]) => defineTables({ v: 1, tags });

  it("is sent as only what it was given, and its record says so, with a signature of what is left", async () => {
    const tag = wrap(() => html`<p>its own</p>`);
    const r = await resumed(`<${tag}><span id="given">given</span> text</${tag}>`, { tables: tablesFor() });
    expect(r.errors).toEqual([]);
    expect(body(r.html)).toBe(
      `<${tag} wake="load"><span id="given">given</span> text<script type="application/earkeep+json">${JSON.stringify({
        v: 1,
        c: -1,
        s: fnv1a("span"),
        u: 1,
        p: [],
      })}</script></${tag}>`,
    );
    expect(r.warnings).toEqual([`<${tag}> is not resumable: its tag is not in the tag table`]);
  });

  it("is drawn again with its parent, however deep in the parent's template it is", async () => {
    wrap(() => html`<p>its own</p>`, "ek-wrapped");
    define("ek-around", () => html`<section><ek-wrapped><b>${"given"}</b></ek-wrapped></section>`);
    const r = await resumed("<ek-around></ek-around>", { tables: tablesFor("ek-around") });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toContain("<ek-around> is not resumable: its template gives content to <ek-wrapped>, which the browser draws again");
    expect(scriptsOf(r.html)).toEqual([
      { v: 1, c: -1, s: -1, p: [] },
      { v: 1, c: 0, s: -1, p: [] },
    ]);
  });

  it("goes up only to the host that drew the content: a host above that, which drew the parent, stays described", async () => {
    wrap(() => html`<p>its own</p>`, "ek-wr");
    define("ek-mid", () => html`<ek-wr><b>${"x"}</b></ek-wr>`);
    define(
      "ek-out",
      () => html`<ek-mid></ek-mid>`,
      (el) => el.attachShadow({ mode: "open" }),
    );
    const r = await resumed("<ek-out></ek-out>", { tables: tablesFor("ek-out", "ek-mid") });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([
      "<ek-mid> is not resumable: its template gives content to <ek-wr>, which the browser draws again",
      "<ek-wr> is not resumable: its tag is not in the tag table",
    ]);
    const out = scriptsOf(r.html).find((one) => one.c === 0);
    expect(out.s).not.toBe(-1);
    expect(out.u).toBeUndefined();
  });

  it("is drawn again with the shadow host whose template drew it, when it sits directly in the shadow root", async () => {
    wrap(() => html`<p>its own</p>`, "ek-sw");
    define(
      "ek-sh",
      () => html`<ek-sw><b>${"x"}</b></ek-sw>`,
      (el) => el.attachShadow({ mode: "open" }),
    );
    const r = await resumed("<ek-sh></ek-sh>", { tables: tablesFor("ek-sh") });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toContain("<ek-sh> is not resumable: its template gives content to <ek-sw>, which the browser draws again");
  });

  it("is put back when it sits in the shadow root of an element that drew nothing of ours", async () => {
    wrap(() => html`<p>its own</p>`, "ek-vw");
    customElements.define(
      "x-vanilla",
      class extends HTMLElement {
        connectedCallback() {
          const root = this.attachShadow({ mode: "open" });
          const inner = this.ownerDocument!.createElement("ek-vw");
          inner.append(this.ownerDocument!.createElement("i"));
          root.append(inner);
        }
      },
    );
    const r = await resumed("<x-vanilla></x-vanilla>", { tables: tablesFor() });
    expect(r.errors).toEqual([]);
    expect(scriptsOf(r.html)).toEqual([{ v: 1, c: -1, s: fnv1a("i"), u: 1, p: [] }]);
  });

  it("is given by the page, not by the host whose slot it was moved into", async () => {
    customElements.define(
      "ek-lay",
      class extends HTMLElement {
        connectedCallback() {
          const slots = new LightSlots(this as never);
          render(html`<div><h1>${"title"}</h1><slot></slot></div>`, this as never, { host: this });
          slots.fill();
        }
      },
    );
    wrap(() => html`<p>its own</p>`, "ek-pw");
    const r = await resumed("<ek-lay><ek-pw><i>g</i></ek-pw></ek-lay>", { tables: tablesFor("ek-lay") });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(["<ek-pw> is not resumable: its tag is not in the tag table"]);
    const scripts = scriptsOf(r.html);
    expect(scripts.find((one) => one.c === -1)).toMatchObject({ u: 1 });
    expect(scripts.find((one) => one.c === 0)!.u).toBeUndefined();
    expect(scripts.find((one) => one.c === 0)!.s).not.toBe(-1);
  });

  it("is put back when the element that drew it is no host of ours (a plain shadow root, light children drawn)", async () => {
    wrap(() => html`<p>its own</p>`, "ek-i1");
    customElements.define(
      "x-mixed",
      class extends HTMLElement {
        connectedCallback() {
          this.attachShadow({ mode: "open" });
          render(html`<ek-i1><b>${"x"}</b></ek-i1>`, this as never, { host: this });
        }
      },
    );
    const r = await resumed("<x-mixed></x-mixed>", { tables: tablesFor() });
    expect(r.errors).toEqual([]);
    expect(scriptsOf(r.html)).toEqual([{ v: 1, c: -1, s: fnv1a("b"), u: 1, p: [] }]);
  });

  it("keeps a host's own drawing when only the page gave content to a host inside what it was given", async () => {
    wrap(() => html`<p>own ${"x"}</p>`, "ek-ok3");
    wrap(() => html`<p>inner</p>`, "ek-in3");
    const r = await resumed("<ek-ok3><ek-in3><i>g</i></ek-in3></ek-ok3>", { tables: tablesFor("ek-ok3") });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(["<ek-in3> is not resumable: its tag is not in the tag table"]);
    const scripts = scriptsOf(r.html);
    expect(scripts.find((one) => one.c === -1)).toMatchObject({ u: 1, p: [] });
    const outer = scripts.find((one) => one.c === 0);
    expect(outer.u).toBeUndefined();
    expect(outer.s).not.toBe(-1);
    expect(body(r.html)).toContain("<p>own x</p>");
  });

  const around = (tag: string, draw: (el: HTMLElement) => unknown) => {
    customElements.define(
      tag,
      class extends HTMLElement {
        connectedCallback() {
          draw(this);
        }
      },
    );
  };
  const scriptsOf = (html: string) =>
    [...html.matchAll(/<script type="application\/earkeep\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

  it("is cleared as before when its parent drew in what it was given after it connected (a repeat)", async () => {
    wrap(() => html`<p>its own</p>`, "ek-wl");
    around("ek-pl", (el) => {
      const draw = (items: string[]) =>
        render(
          html`<ek-wl>${repeat(
            items,
            (k) => k,
            (k) => html`<li>${k}</li>`,
          )}</ek-wl>`,
          el as never,
          { host: el },
        );
      draw([]);
      draw(["a", "b"]);
    });
    const r = await resumed("<ek-pl></ek-pl>", { tables: tablesFor("ek-pl") });
    expect(r.errors).toEqual([]);
    // Both are drawn again in the browser, the parent as the one that drew the content: nothing of it is left to wipe unseen.
    expect(scriptsOf(r.html)).toEqual([
      { v: 1, c: -1, s: -1, p: [] },
      { v: 1, c: 0, s: -1, p: [] },
    ]);
    expect(r.warnings).toContain("<ek-pl> is not resumable: its template gives content to <ek-wl>, which the browser draws again");
  });

  it("is cleared as before when its parent switched a branch in what it was given after it connected", async () => {
    wrap(() => html`<p>its own</p>`, "ek-wb");
    around("ek-pb", (el) => {
      const draw = (late: boolean) =>
        render(html`<ek-wb>${late ? html`<b>late</b>` : html`<i>early</i>`}</ek-wb>`, el as never, { host: el });
      draw(false);
      draw(true);
    });
    const r = await resumed("<ek-pb></ek-pb>", { tables: tablesFor("ek-pb") }, {});
    expect(r.errors).toEqual([]);
    expect(scriptsOf(r.html)).toEqual([
      { v: 1, c: -1, s: -1, p: [] },
      { v: 1, c: 0, s: -1, p: [] },
    ]);
    expect(r.warnings).toContain("<ek-pb> is not resumable: its template gives content to <ek-wb>, which the browser draws again");
  });

  it("leaves a parent whose part is a direct child of such a host to be drawn again, since the host's own drawing moves what it counts", async () => {
    wrap(() => html`<p>its own</p>`, "ek-wa");
    define("ek-pa", () => html`<ek-wa>Hi ${"Ada"}</ek-wa>`);
    const r = await resumed("<ek-pa></ek-pa>", { tables: tablesFor("ek-pa") });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toContain("<ek-pa> is not resumable: its template gives content to <ek-wa>, which the browser draws again");
    expect(scriptsOf(r.html)).toEqual([
      { v: 1, c: -1, s: -1, p: [] },
      { v: 1, c: 0, s: -1, p: [] },
    ]);
  });

  it("puts back a host given by the page inside another that is put back, whose own drawing is gone by then", async () => {
    wrap(() => html`<p>outer</p>`, "ek-pb1");
    wrap(() => html`<p>inner</p>`, "ek-pb2");
    const r = await resumed("<ek-pb1><ek-pb2><i>g</i></ek-pb2></ek-pb1>", { tables: tablesFor() });
    expect(r.errors).toEqual([]);
    expect(scriptsOf(r.html)).toEqual([
      { v: 1, c: -1, s: fnv1a("i"), u: 1, p: [] },
      { v: 1, c: -1, s: fnv1a("ek-pb2"), u: 1, p: [] },
    ]);
    expect(body(r.html)).not.toContain("outer");
  });

  it("is put back too when its own drawing is one part of its own (no range of markers to leave out)", async () => {
    const tag = wrap(() => unsafeHTML("<b>own</b>"));
    const r = await resumed(`<${tag}><i>given</i></${tag}>`, { tables: tablesFor() });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([`<${tag}> is not resumable: its tag is not in the tag table`]);
    expect(scriptsOf(r.html)).toHaveLength(1);
  });

  it("is left as it is when it was given nothing but blanks (the stale record wipes only its own drawing)", async () => {
    const tag = wrap(() => html`<p>its own</p>`);
    const r = await resumed(`<${tag}> </${tag}>`, { tables: tablesFor() });
    expect(r.errors).toEqual([]);
    expect(body(r.html)).toContain("<p>its own</p>");
    expect(body(r.html)).toContain('"s":-1');
  });
});

describe("a template element in a host", () => {
  it("holds no part and no marker once the page is written", async () => {
    const t = await edge(() => html`<template><i>${"x"}</i></template><p>y</p>`);
    expect(t.result.errors).toEqual([]);
    expect(t.html).not.toMatch(/<!--[[\]]-->/);
    expect(t.parts).toEqual([]);
  });
});

describe("a bug in the writer's inputs", () => {
  it("is not a stale host: it fails the render", async () => {
    await expect(
      edge(() => html`<p>x</p>`, {
        resume: {
          tables: {
            ...defineTables({ v: 1, tags: [] }),
            indexOf: () => {
              throw new Error("boom");
            },
          },
        },
      }),
    ).rejects.toThrow("boom");
  });
});

describe("the page's own options", () => {
  it("hosts inside what is stripped are gone before the scripts are written", async () => {
    const result = await resumed('<div class="x"><ek-hello></ek-hello></div><ek-hello></ek-hello>', {}, { strip: [".x"] });
    expect(result.errors).toEqual([]);
    expect(body(result.html).match(/earkeep\+json/g)).toHaveLength(1);
    expect(body(result.html)).not.toContain('class="x"');
  });
});

describe("the development check (SSR-27)", () => {
  // Text directly in a table is moved out of it by the parser, so the path the writer wrote misses.
  const table = () => html`<table>${"x"}</table>`;

  it("fails the render when a path misses its node after the page is parsed again, and gives the original page back", async () => {
    const r = await edge(table);
    expect(r.result.ok).toBe(false);
    expect(r.result.errors).toEqual([
      `The resumable page does not match its scripts: <ek-edge-${count}>: the path [0] gap 0 does not hold "x"`,
    ]);
    expect(r.result.html).toContain("<body><ek-edge-" + count + "></ek-edge-" + count + "></body>");
  });

  it("is left to the option, and runs by default in development", async () => {
    expect((await edge(table, { resume: { check: false } })).result.ok).toBe(true);
    expect((await edge(table, { resume: { check: undefined } })).result.ok).toBe(false);
  });

  const host = (script: string, inner = "<p>Ada</p>") =>
    `<ek-hello>${inner}<script type="application/earkeep+json">${script}</script></ek-hello>`;
  const good = '{"v":7,"c":0,"s":4111221743,"p":[]}';

  it("reports a count that differs, a path that leaves the tree, a tag, a gap's text, a bad signature and a script that is not integers", () => {
    expect(checkResume("<p></p>", [[]])).toEqual(["1 hosts got a script, and the parsed page has 0"]);
    expect(checkResume(host(good), [[]])).toEqual([]);
    expect(checkResume(host(good), [[{ path: [1], tag: "p" }]])).toEqual(["<ek-hello>: the path [1] leaves the tree"]);
    expect(checkResume(host(good), [[{ path: [-1], tag: "p" }]])).toEqual(["<ek-hello>: the path [-1] leaves the tree"]);
    expect(checkResume(host(good), [[{ path: [0, 0], tag: "b" }]])).toEqual(["<ek-hello>: the path [0,0] leaves the tree"]);
    expect(checkResume(host(good), [[{ path: [0], tag: "b" }]])).toEqual(["<ek-hello>: the path [0] does not land on a <b>"]);
    expect(checkResume(host(good), [[{ path: [0], text: { g: 0, f: 0, value: "Zed" } }]])).toEqual([
      '<ek-hello>: the path [0] gap 0 does not hold "Zed"',
    ]);
    expect(checkResume(host(good), [[{ path: [0], text: { g: 0, f: 1, value: "da" } }]])).toEqual([]);
    expect(checkResume(host('{"v":7,"c":0,"s":1,"p":[]}'), [[]])).toEqual(["<ek-hello>: its signature is not the parsed tree's"]);
    expect(checkResume(host('{"v":7.5,"c":0,"s":4111221743,"p":[]}'), [[]])).toEqual(["<ek-hello>: script.v is 7.5, not an integer"]);
  });

  it("counts a comment of the template as a unit of its gap, as the writer does (SSR-25)", () => {
    const sig = fnv1a("p");
    const page = `<ek-hello><p>ab<!-- c -->de</p><script type="application/earkeep+json">{"v":7,"c":0,"s":${sig},"p":[]}</script></ek-hello>`;
    // "de" starts at unit 3, after the two letters and the comment.
    expect(checkResume(page, [[{ path: [0], text: { g: 0, f: 3, value: "de" } }]])).toEqual([]);
    expect(checkResume(page, [[{ path: [0], text: { g: 0, f: 2, value: "de" } }]])).toEqual([
      '<ek-hello>: the path [0] gap 0 does not hold "de"',
    ]);
    // Past what the gap holds, or across the comment.
    expect(checkResume(page, [[{ path: [0], text: { g: 0, f: 4, value: "ef" } }]])).toEqual([
      '<ek-hello>: the path [0] gap 0 does not hold "ef"',
    ]);
    expect(checkResume(page, [[{ path: [0], text: { g: 0, f: 1, value: "bde" } }]])).toEqual([
      '<ek-hello>: the path [0] gap 0 does not hold "bde"',
    ]);
  });

  it("passes the declarative shadow root a host's light text follows", () => {
    const page = `<ek-card><template shadowrootmode="open"><h3>Notes</h3></template>Light${'<script type="application/earkeep+json">{"v":7,"c":6,"s":%S,"p":[]}</script>'.replace("%S", String(fnv1a("h3")))}</ek-card>`;
    expect(checkResume(page, [[{ path: [], text: { g: 0, f: 0, value: "Light" } }]])).toEqual([]);
  });

  it("walks a declarative shadow root the way a browser makes it, counting its style", () => {
    const shadow =
      '<ek-card><template shadowrootmode="open"><style>x{}</style><h3>Notes</h3></template>Light<script type="application/earkeep+json">{"v":7,"c":6,"s":%S,"p":[]}</script></ek-card>';
    const sig = fnv1a("style,h3");
    expect(checkResume(shadow.replace("%S", String(sig)), [[{ path: [-1, 1], tag: "h3" }]])).toEqual([]);
    expect(checkResume(shadow.replace("%S", String(sig)), [[{ path: [-1, 0], tag: "h3" }]])).toEqual([
      "<ek-card>: the path [-1,0] does not land on a <h3>",
    ]);
  });
});

describe("the wire format", () => {
  it("names the first value that is not an integer or whose key is not in the table", () => {
    expect(wireProblem({ v: 7, p: [{ k: 0, a: [0, -1], y: [4128222293] }] })).toBeNull();
    expect(wireProblem({ v: 1.5 })).toBe("script.v is 1.5, not an integer");
    expect(wireProblem({ p: [{ k: "text" }] })).toBe('script.p[0].k is "text", not an integer');
    expect(wireProblem({ p: [{ a: [0, null] }] })).toBe("script.p[0].a[1] is null, not an integer");
    expect(wireProblem({ q: [[1]] })).toBe("script.q[0] is an array in an array");
    expect(wireProblem({ href: 1 })).toBe('script has the key "href", which is not in the key table');
    expect(wireProblem({ p: [{ kk: 1 }] })).toBe('script.p[0] has the key "kk", which is not in the key table');
  });

  it("hashes with 32-bit FNV-1a over UTF-16 units, and looks a tag up by value (SSR-33)", () => {
    expect(fnv1a("")).toBe(2166136261);
    expect(fnv1a("a")).toBe(3826002220);
    expect(fnv1a("\u{1F600}")).toBe(fnv1a("😀"));
    const tables = defineTables({ v: 3, tags: ["x-a", "x-b"] });
    expect(tables.indexOf("tags", "x-b")).toBe(1);
    expect(tables.indexOf("tags", "x-c")).toBeUndefined();
  });
});

describe("a host that cannot sleep (BLD-18)", () => {
  it("is a host whose event the bootstrap does not hear: it wakes on load, and the event leaves its script (SSR-34)", async () => {
    const r = await edge(() => html`<p @dblclick=${() => {}}>x</p><b>${"y"}</b>`, { resume: { entry: "/runtime.js" } });
    expect(r.result.errors).toEqual([]);
    expect(r.result.warnings).toEqual([]);
    expect(r.html).toMatch(/^<ek-edge-\d+ wake="load">/);
    expect(r.parts).toEqual([{ k: 0, a: [1], g: 0, f: 0 }]);
    // The runtime comes as a module script after the page, to wake it.
    expect(r.result.html).toMatch(/<script type="module" src="\/runtime\.js"><\/script><\/body>/);
  });

  it("replaces a wake that would hold the host asleep", async () => {
    const r = await edge(() => html`<p @dblclick=${() => {}}>x</p>`, {
      markup: (tag) => `<${tag} wake="interaction"></${tag}>`,
      resume: { entry: "/r.js" },
    });
    expect(r.html).toMatch(/^<ek-edge-\d+ wake="load">/);
    expect(r.result.html).toContain('<script type="module" src="/r.js">');
  });

  it("keeps the wake its author wrote", async () => {
    const r = await edge(() => html`<p @dblclick=${() => {}}>x</p>`, {
      markup: (tag) => `<${tag} wake="idle"></${tag}>`,
      resume: { entry: "/r.js" },
    });
    expect(r.html).toMatch(/^<ek-edge-\d+ wake="idle">/);
    expect(r.result.html).toContain('<script type="module" src="/r.js">');
  });

  it("brings the runtime for a host that wakes when visible, and for none that sleeps until an event", async () => {
    const visible = await edge(() => html`<p>${"x"}</p>`, {
      markup: (tag) => `<${tag} wake="visible"></${tag}>`,
      resume: { entry: "/r.js" },
    });
    expect(visible.result.html).toContain('<script type="module" src="/r.js">');
    const plain = await edge(() => html`<p>${"x"}</p>`, {
      markup: (tag) => `<${tag} wake="interaction"></${tag}>`,
      resume: { entry: "/r.js" },
    });
    expect(plain.result.html).not.toContain('type="module"');
    const noEntry = await edge(() => html`<p>${"x"}</p>`, { markup: (tag) => `<${tag} wake="load"></${tag}>` });
    expect(noEntry.result.html).not.toContain('type="module"');
  });
});

describe("the build a renderer is given (BLD-21)", () => {
  const page = (head = "") => `<!doctype html><html><head>${head}</head><body><ek-hello wake="load"></ek-hello></body></html>`;

  it("is asked for in each render when it is a function, so a development server hands over the current tables", async () => {
    let v = 1;
    const renderer = createRenderer({ build: async () => ({ tables: { v: v++, tags: ["ek-hello"] }, entry: "/r.js" }) });
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const r = await renderer.render({ url: "https://app.test/", html: page() });
      ids.push(JSON.parse(/earkeep\+json">(.*?)<\/script>/.exec(r.html)![1]).v);
    }
    expect(ids).toEqual([1, 2]);
  });

  it("is needed: a render without one fails, and the page comes back as it was sent", async () => {
    const r = await createRenderer().render({ url: "https://app.test/", html: page() });
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toContain("no resume tables");
    expect(r.html).toBe(page());
    const partial = await createRenderer({ build: {} as never }).render({ url: "https://app.test/", html: page() });
    expect([partial.ok, partial.html]).toEqual([false, page()]);
  });

  it("brings no second script for the runtime entry when the page loads it already (the plugin puts one in every page)", async () => {
    const own = '<script type="module" src="/r.js"></script>';
    const r = await createRenderer({ build: { tables, entry: "/r.js" } }).render({ url: "https://app.test/", html: page(own) });
    expect(r.html.match(/src="\/r\.js"/g)).toHaveLength(1);
    // The bootstrap is there all the same: it holds the first interaction until the entry is in.
    expect(r.html).toContain('import("/r.js")');
    const without = await createRenderer({ build: { tables, entry: "/r.js" } }).render({ url: "https://app.test/", html: page() });
    expect(without.html.match(/src="\/r\.js"/g)).toHaveLength(1);
  });

  it("brings its script all the same when the page preloads the entry and has another module script: nothing says that one imports it", async () => {
    const preload = '<link rel="modulepreload" crossorigin href="/r.js"><script type="module" src="/assets/index-1.js"></script>';
    const r = await createRenderer({ build: { tables, entry: "/r.js" } }).render({ url: "https://app.test/", html: page(preload) });
    expect(r.html.match(/<script type="module" src="\/r\.js">/g)).toHaveLength(1);
    expect(r.html).toContain('import("/r.js")');
  });

  it("brings its script when the page only preloads the entry: a preload runs nothing", async () => {
    const r = await createRenderer({ build: { tables, entry: "/r.js" } }).render({
      url: "https://app.test/",
      html: page('<link rel="modulepreload" href="/r.js">'),
    });
    expect(r.html.match(/<script type="module" src="\/r\.js">/g)).toHaveLength(1);
  });
});
