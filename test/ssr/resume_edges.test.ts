/** The resume writer beyond the doc's examples: text addressing, ranges, hosts it cannot describe, the development check and the wire rules. */
import { describe, it, expect } from "vitest";
import { createRef, html, repeat, unsafeHTML } from "../../src/template.ts";
import { EVENTS, defineTables, fnv1a, wireProblem } from "../../src/resume/wire.ts";
import { recordOverlayPath } from "../../src/server_protocol.ts";
import { checkResume } from "../../src/ssr/resume_check.ts";
import type { ResumeOptions } from "../../src/ssr/resume.ts";
import type { HTMLElement } from "../../src/ssr/dom/nodes.ts";
import { body, define, resumed } from "./resume_fixtures.ts";

interface Edge {
  names?: string[];
  branches?: string[];
  tags?: string[];
  resume?: Partial<ResumeOptions>;
  attach?: Parameters<typeof define>[2];
  markup?: (tag: string) => string;
}

let count = 0;

/** The script of a host the writer could not describe (its tag is the one defined last). */
const drawnAgain = (_: number, unlisted = false) => ({ v: 1, c: unlisted ? -1 : 0, s: -1, p: [] });

/** Defines a host of its own that draws `template`, renders a page with it and returns the page and its script. */
async function edge(template: (el: HTMLElement) => unknown, o: Edge = {}) {
  const tag = `ek-edge-${++count}`;
  define(tag, template, o.attach);
  const tables = defineTables({ v: 1, tags: o.tags ?? [tag], names: o.names ?? [], overlays: [], branches: o.branches ?? [] });
  const result = await resumed(o.markup?.(tag) ?? `<${tag}></${tag}>`, { tables, ...o.resume });
  const scripts = [...result.html.matchAll(/<script type="application\/earkeep\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  return { result, scripts, parts: scripts[0]?.p, html: body(result.html) };
}

describe("text parts", () => {
  it("count a newline once however the page wrote it (CR LF and a lone CR)", async () => {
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

  it("survive the newline a parser drops after a <pre> start tag", async () => {
    const pre = await edge(() => html`<pre>${"\nfoo"}</pre>`);
    expect(pre.result.errors).toEqual([]);
    expect(pre.html).toContain("<pre>\n\nfoo</pre>");
    expect(pre.parts).toEqual([{ k: 0, a: [0], g: 0, f: 0 }]);
    // An empty text before the newline does not hide it from the serializer.
    const empty = await edge(() => html`<pre>${""}${"\nfoo"}</pre>`);
    expect(empty.result.errors).toEqual([]);
    expect(empty.html).toContain("<pre>\n\nfoo</pre>");
  });

  it("count UTF-16 units, so a surrogate pair is two", async () => {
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
    expect(text.parts).toEqual([{ k: 0, a: [], g: 0, f: 0 }]);
    expect((await edge(() => null)).parts).toEqual([]);
  });
});

describe("ranges", () => {
  const files = ["a", "b"];

  it("write one width for items of the same width, and none for width 1", async () => {
    const wide = await edge(
      () =>
        html`<dl>${repeat(
          files,
          (k) => k,
          (k) => html`<dt>${k}</dt><dd>x</dd>`,
        )}</dl>`,
    );
    expect(wide.result.errors).toEqual([]);
    expect(wide.parts).toEqual([{ k: 4, a: [0], r: 0, m: 2, w: 2, y: [fnv1a("a"), fnv1a("b")], q: [{ k: 0, a: [], g: 0, f: 0 }] }]);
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

  it("make a host stale when the items differ in their parts, since the parts are written once", async () => {
    const mixed = await edge(
      () =>
        html`<dl>${repeat(
          files,
          (k) => k,
          (k) => (k === "a" ? html`<dt>${k}</dt><dd>x</dd>` : html`<dt>x</dt>`),
        )}</dl>`,
    );
    expect(mixed.scripts).toEqual([drawnAgain(count)]);
    expect(mixed.result.warnings).toEqual([`<ek-edge-${count}> is not resumable: the items of a repeat have different parts`]);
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
    expect(root.parts).toEqual([{ k: 4, a: [], r: 0, m: 2, y: [fnv1a("a"), fnv1a("b")], q: [{ k: 0, a: [], g: 0, f: 0 }] }]);
  });

  it("a conditional branch with no parts has no parts list, and the range starts after earlier elements", async () => {
    const branch = await edge(() => html`<section><i></i>${html`<div>x</div>`}</section>`, { branches: ["<div>x</div>"] });
    expect(branch.result.errors).toEqual([]);
    expect(branch.parts).toEqual([{ k: 5, a: [0], r: 1, m: 1, b: 0 }]);
  });

  it("make a host stale at the server when two keys hash alike", async () => {
    expect(fnv1a("k32728")).toBe(fnv1a("k261234"));
    const collide = await edge(
      () =>
        html`<ul>${repeat(
          ["k32728", "k261234"],
          (k) => k,
          (k) => html`<li>${k}</li>`,
        )}</ul>`,
    );
    expect(collide.scripts).toEqual([drawnAgain(count)]);
    expect(collide.html).toBe(
      `<ek-edge-${count} wake="load"><ul><li>k32728</li><li>k261234</li></ul><script type="application/earkeep+json">{"v":1,"c":0,"s":-1,"p":[]}</script></ek-edge-${count}>`,
    );
    expect(collide.result.warnings).toEqual([`<ek-edge-${count}> is not resumable: two keys of a repeat hash alike`]);
  });
});

describe("bindings", () => {
  it("name attributes, booleans and properties in the name table, and events in the event list", async () => {
    const kinds = await edge(
      () => html`<input ?disabled=${true} .value=${"v"} class=${"c"} @change=${() => {}} @keyup.prevent=${() => {}}>`,
      {
        names: ["class", "disabled", "value"],
      },
    );
    expect(kinds.result.errors).toEqual([]);
    expect(kinds.parts).toEqual([
      { k: 1, a: [0], n: 1 },
      { k: 2, a: [0], n: 2 },
      { k: 1, a: [0], n: 0 },
      { k: 3, a: [0], n: EVENTS.indexOf("change") },
      { k: 3, a: [0], n: EVENTS.indexOf("keyup"), e: 1 },
    ]);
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
  it("a name the build does not list", () => stale(() => html`<a href=${"/"}>x</a>`, "the name href is not in the name table"));
  it("a ref", () => stale(() => html`<p ref=${createRef()}>x</p>`, "a ref binding"));
  it("a listener of the document", () => stale(() => html`<p @document:keydown=${() => {}}>x</p>`, "a global binding"));
  it("a list", () => stale(() => html`<p>${[html`<b>1</b>`, html`<b>2</b>`]}</p>`, "list content"));
  it("unsafe markup", () => stale(() => html`<p>${unsafeHTML("<b>x</b>")}</p>`, "html content"));
  it("a node", () => stale(() => html`<p>${document.createElement("b")}</p>`, "node content"));
  it("an item that is not a template", () =>
    stale(
      () =>
        html`<ul>${repeat(
          ["a"],
          (k) => k,
          (k) => k as never,
        )}</ul>`,
      "a repeat item is not a template",
    ));
  it("a branch that begins with text", () =>
    stale(() => html`<p>${html`hi <b>${"x"}</b>`}</p>`, "a branch or an item does not begin and end with an element", {
      branches: ["hi <b></b>"],
    }));
  it("a branch with a comment", () =>
    stale(() => html`<p>${html`<b></b><!-- c --><b></b>`}</p>`, "a branch or an item holds a comment", {
      branches: ["<b></b><!-- c --><b></b>"],
    }));
  it("a branch the build does not list", () =>
    stale(() => html`<p>${html`<b></b>`}</p>`, "a conditional's template is not in the branch table"));
  it("a text part followed by a comment", () => stale(() => html`<p>${"a"}<!-- c --></p>`, "a comment follows a text part"));
  it("an overlay the build does not list", () =>
    stale(() => html`<p>x</p>`, "the overlay /nope is not in the overlay table", { resume: { overlaysOf: () => ["/nope"] } }));
  it("a part in an item's second element", () =>
    stale(
      () =>
        html`<dl>${repeat(
          ["a"],
          (k) => k,
          (k) => html`<dt>x</dt><dd>${k}</dd>`,
        )}</dl>`,
      "a part is not reachable from its base by element steps",
    ));
  it("a text with a NUL", () => stale(() => html`<p>${"a\0b"}</p>`, "a text holds a NUL, which a parser replaces"));
  it("rows written directly in a table", () =>
    stale(
      () =>
        html`<table>${repeat(
          ["a"],
          (k) => k,
          (k) => html`<tr><td>${k}</td></tr>`,
        )}</table>`,
      "a part is a direct child of a <table> (BLD-16)",
    ));
  it("a prevented default inside a repeat's item", () =>
    stale(
      () =>
        html`<ul>${repeat(
          ["a"],
          (k) => k,
          (k) => html`<li><a href="#x" @click.prevent=${() => {}}>${k}</a></li>`,
        )}</ul>`,
      "@click.prevent inside a repeat or a conditional (BLD-18)",
    ));
  it("a prevented default inside a conditional's branch", () =>
    stale(
      () => html`<p>${html`<a href="#x" @submit.prevent=${() => {}}>x</a>`}</p>`,
      "@submit.prevent inside a repeat or a conditional (BLD-18)",
      { branches: ['<a href="#x">x</a>'] },
    ));
  it("a closed shadow root", () =>
    stale(() => html`<p>x</p>`, "its shadow root is closed", { attach: (el) => el.attachShadow({ mode: "closed" }) }));
});

describe("a template element in a host", () => {
  it("holds no part and no marker once the page is written", async () => {
    const t = await edge(() => html`<template><i>${"x"}</i></template><p>y</p>`);
    expect(t.result.errors).toEqual([]);
    expect(t.html).not.toMatch(/<!--[[\]]-->/);
    expect(t.parts).toEqual([]);
  });
});

describe("overlays", () => {
  it("are the paths the views on the way up recorded, outermost first, through shadow roots", async () => {
    define("ek-ov", (el) => {
      recordOverlayPath(el, "/files");
      return html`<p>x</p>`;
    });
    define(
      "ek-shell",
      (el) => {
        recordOverlayPath(el, "/");
        return html`<ek-ov></ek-ov>`;
      },
      (el) => el.attachShadow({ mode: "open" }),
    );
    const tables = defineTables({ v: 1, tags: ["ek-shell", "ek-ov"], names: [], overlays: ["/", "/files"], branches: [] });
    const result = await resumed("<ek-shell></ek-shell>", { tables });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const scripts = [...result.html.matchAll(/<script type="application\/earkeep\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    // The inner host's script is first in the page: it is inside the shell's shadow root.
    expect(scripts.map((s) => [s.c, s.o])).toEqual([
      [1, [0, 1]],
      [0, [0]],
    ]);
  });
});

describe("a bug in the writer's inputs", () => {
  it("is not a stale host: it fails the render", async () => {
    await expect(
      edge(() => html`<p>x</p>`, {
        resume: {
          overlaysOf: () => {
            throw new Error("boom");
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

  it("hashes with 32-bit FNV-1a over UTF-16 units, and looks tables up by value", () => {
    expect(fnv1a("")).toBe(2166136261);
    expect(fnv1a("a")).toBe(3826002220);
    expect(fnv1a("\u{1F600}")).toBe(fnv1a("😀"));
    const tables = defineTables({ v: 3, tags: ["x-a", "x-b"], names: ["n"], overlays: ["/"], branches: ["<b></b>"] });
    expect([
      tables.indexOf("tags", "x-b"),
      tables.indexOf("names", "n"),
      tables.indexOf("overlays", "/"),
      tables.indexOf("branches", "<b></b>"),
    ]).toEqual([1, 0, 0, 0]);
    expect(tables.indexOf("tags", "x-c")).toBeUndefined();
  });
});

describe("a host that cannot sleep (BLD-18)", () => {
  it("is a host whose event the bootstrap does not hear: it wakes on load, and the event leaves its script", async () => {
    const r = await edge(() => html`<p @dblclick=${() => {}}>x</p><b>${"y"}</b>`, { resume: { entry: "/runtime.js" } });
    expect(r.result.errors).toEqual([]);
    expect(r.result.warnings).toEqual([]);
    expect(r.html).toMatch(/^<ek-edge-\d+ wake="load">/);
    expect(r.parts).toEqual([{ k: 0, a: [1], g: 0, f: 0 }]);
    // The runtime comes as a module script after the page, to wake it.
    expect(r.result.html).toMatch(/<script type="module" src="\/runtime\.js"><\/script><\/body>/);
  });

  it("is also a host with a modifier besides .prevent", async () => {
    const r = await edge(() => html`<p @click.stop=${() => {}}>x</p>`);
    expect(r.html).toMatch(/^<ek-edge-\d+ wake="load">/);
    expect(r.parts).toEqual([]);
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
