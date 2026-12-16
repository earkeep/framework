/**
 * Ranges a server drew that a record can describe whole (SSR-25): lists, text at the edge of a branch or an item, a comment of
 * the template, parts in an item's second element, items of different shapes, unsafe markup, a node, a NUL. Each page is what
 * the real writer writes (`test/ssr/resume_ranges.test.ts` pins them); each element keeps the server's nodes when it wakes,
 * with no mismatch, and goes on updating them. The pages are parsed by the project's DOM: in Chromium, the HTML parser's.
 */
import { fnv1a } from "../../../src/resume/wire.ts";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { UIElement } from "../../../src/element.ts";
import { reactive } from "../../../src/reactivity.ts";
import { configureResume } from "../../../src/resume/client.ts";
import { defineTables } from "../../../src/resume/wire.ts";
import { drawnFrom, initial, tags, templates, type RangeState } from "./resume_range_templates.ts";
import { pages } from "./resume_range_pages.ts";
import { settle } from "./helpers.ts";

const tables = defineTables({ v: 7, tags });
const state = reactive<RangeState>(initial());
const replaced = document.createElement("u");
let warn: MockInstance;

beforeAll(() => {
  configureResume({ tables });
  for (const tag of tags) {
    if (!customElements.get(tag)) {
      customElements.define(
        tag,
        class extends UIElement {
          render() {
            return templates[tag](state);
          }
        },
      );
    }
  }
});

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  Object.assign(state, initial(), { node: state.node });
  state.node = document.createElement("i");
});

/**
 * The server's page for `tag`, parsed and woken: its elements are connected once defined, as the browser does when the
 * modules have loaded. `before` reads the nodes of the parsed page; none of the server's nodes may be replaced.
 */
async function wake<T>(tag: (typeof tags)[number], before: (box: HTMLElement) => T = () => undefined as T) {
  Object.assign(state, drawnFrom[tag]);
  const box = document.createElement("div");
  box.innerHTML = pages[tag];
  const kept = before(box);
  document.body.append(box);
  await settle();
  expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([]);
  return { box, p: box.querySelector("p")!, kept };
}

/** The markup of `el` without the markers a drawing is adopted through. */
const shown = (el: Element) => el.innerHTML.replace(/<!--\[-->|<!--\]-->/g, "");
const same = (a: unknown, b: unknown) => expect(a === b).toBe(true);

describe("a list (no repeat)", () => {
  it("of text items, which the parser made one node of: split into the items, then grown, shrunk and emptied", async () => {
    const { p, kept } = await wake("ek-words", (box) => box.querySelector("p")!.firstChild);
    expect(shown(p)).toBe("ab");
    // The server's node is the first item's, split where the second begins.
    same(p.firstChild!.nextSibling, kept);
    expect((kept as Text).data).toBe("a");
    state.words = ["a", "b", "c"];
    await settle();
    expect(shown(p)).toBe("abc");
    same(p.firstChild!.nextSibling, kept);
    state.words = ["z"];
    await settle();
    expect(shown(p)).toBe("z");
    state.words = [];
    await settle();
    expect(shown(p)).toBe("");
    state.words = ["q", "r"];
    await settle();
    expect(shown(p)).toBe("qr");
  });

  it("of every kind of item: the template's element is kept, and the nested list, the null and the text update in place", async () => {
    const { p, kept } = await wake("ek-mix", (box) => box.querySelector("b"));
    same(p.querySelector("b"), kept);
    expect(shown(p)).toBe("a<b>Ada</b>Adad");
    state.name = "Linus";
    await settle();
    same(p.querySelector("b"), kept);
    expect(shown(p)).toBe("a<b>Linus</b>Linusd");
  });
});

describe("text at the edges of a range", () => {
  it("a branch that begins and ends with text: the element is kept, and the branch goes and comes back between the text around it", async () => {
    const { p, kept } = await wake("ek-edges", (box) => box.querySelector("b"));
    same(p.querySelector("b"), kept);
    expect(shown(p)).toBe("pre hi <b>Ada</b> tail!");
    state.name = "Linus";
    await settle();
    expect(shown(p)).toBe("pre hi <b>Linus</b> tail!");
    state.open = false;
    await settle();
    expect(shown(p)).toBe("pre !");
    state.open = true;
    await settle();
    expect(shown(p)).toBe("pre hi <b>Linus</b> tail!");
  });

  it("a branch that is all text, with a part at its top: the server's text node is the part's", async () => {
    const { p, kept } = await wake("ek-bare", (box) => box.querySelector("p")!.firstChild);
    expect(shown(p)).toBe("hello Ada");
    expect(p.contains(kept as Node)).toBe(true);
    state.name = "Linus";
    await settle();
    expect(shown(p)).toBe("hello Linus");
    state.open = false;
    await settle();
    expect(shown(p)).toBe("");
    state.open = true;
    await settle();
    expect(shown(p)).toBe("hello Linus");
  });

  it("items that begin and end with text: each item's element is kept, through a reorder, an insertion and a removal", async () => {
    const { p, kept } = await wake("ek-tails", (box) => [...box.querySelectorAll("b")]);
    expect(shown(p).replace(/<!---->/g, "")).toContain("hi <b>a</b> tail");
    const [a, b] = kept;
    state.files = ["b", "a"];
    await settle();
    expect(shown(p)).toBe("hi <b>b</b> tailhi <b>a</b> tail");
    expect([...p.querySelectorAll("b")]).toEqual([b, a]);
    state.files = ["b", "c", "a"];
    await settle();
    expect(shown(p)).toBe("hi <b>b</b> tailhi <b>c</b> tailhi <b>a</b> tail");
    same(p.querySelectorAll("b")[0], b);
    same(p.querySelectorAll("b")[2], a);
    state.files = ["c"];
    await settle();
    expect(shown(p)).toBe("hi <b>c</b> tail");
  });
});

describe("a comment of the template (a unit of its gap)", () => {
  it("between two text parts, and in a branch: the comment and the elements are kept", async () => {
    const { box, kept } = await wake("ek-comment", (b) => ({
      comment: b.querySelector("p")!.childNodes[1],
      i: b.querySelector("i"),
      section: b.querySelector("section"),
    }));
    const p = box.querySelector("p")!;
    expect(shown(p)).toBe("Ada<!-- c -->2");
    expect([...p.childNodes].includes(kept.comment)).toBe(true);
    same(box.querySelector("i"), kept.i);
    state.name = "Linus";
    state.count = 12;
    await settle();
    expect(shown(p)).toBe("Linus<!-- c -->12");
    expect(shown(box.querySelector("section")!)).toBe("<b></b><!-- c --><i>Linus</i>");
    same(box.querySelector("i"), kept.i);
    state.open = false;
    await settle();
    expect(shown(box.querySelector("section")!)).toBe("");
    state.open = true;
    await settle();
    expect(shown(box.querySelector("section")!)).toBe("<b></b><!-- c --><i>Linus</i>");
  });
});

describe("a text part below the top of a branch", () => {
  it("is in a gap of its own after an element, counted from the gap's start: the element and the text nodes are kept", async () => {
    const { p, kept } = await wake("ek-later", (box) => box.querySelector("b"));
    same(p.querySelector("b"), kept);
    expect(shown(p)).toBe("pre <b></b>Ada tail");
    state.name = "Linus";
    await settle();
    expect(shown(p)).toBe("pre <b></b>Linus tail");
    state.open = false;
    await settle();
    expect(shown(p)).toBe("pre ");
  });
});

describe("parts deeper in an item", () => {
  it("are reached by the steps from the item's first element, past a binding, and each item keeps its nodes", async () => {
    const { box, kept } = await wake("ek-deep", (b) => [...b.querySelectorAll("b")]);
    const ul = box.querySelector("ul")!;
    expect([...ul.querySelectorAll("b")]).toEqual(kept);
    state.files = ["b", "a"];
    await settle();
    expect([...ul.querySelectorAll("b")]).toEqual([kept[1], kept[0]]);
    expect(shown(ul)).toBe('<li><b class="b">b</b></li><li><b class="a">a</b></li>');
  });
});

describe("a repeat that starts in the middle of a gap", () => {
  it("inside a branch: the branch's text before it stays out of the first item, and the items are kept", async () => {
    const { box, kept } = await wake("ek-midrepeat", (b) => [...b.querySelectorAll("b")]);
    const p = box.querySelector("p")!;
    expect([...p.querySelectorAll("b")]).toEqual(kept);
    expect(shown(p)).toBe("pre <b>a</b><b>b</b>");
    state.files = ["b", "a", "c"];
    await settle();
    expect(shown(p)).toBe("pre <b>b</b><b>a</b><b>c</b>");
    expect([...p.querySelectorAll("b")].slice(0, 2)).toEqual([kept[1], kept[0]]);
    state.open = false;
    await settle();
    expect(shown(p)).toBe("pre ");
  });
});

describe("a host that draws a list or a repeat and nothing else", () => {
  it("a list: the items are the host's own parts", async () => {
    const box = document.createElement("div");
    box.innerHTML = pages["ek-rootlist"];
    document.body.append(box);
    await settle();
    expect(warn.mock.calls).toEqual([]);
    const host = box.firstElementChild!;
    expect(shown(host)).toBe("ab");
    state.words = ["x", "y", "z"];
    await settle();
    expect(shown(host)).toBe("xyz");
  });

  it("a repeat: each item's element is kept", async () => {
    const box = document.createElement("div");
    box.innerHTML = pages["ek-rootrepeat"];
    const kept = [...box.querySelectorAll("i")];
    document.body.append(box);
    await settle();
    expect(warn.mock.calls).toEqual([]);
    expect([...box.querySelectorAll("i")]).toEqual(kept);
    state.files = ["b", "a"];
    await settle();
    expect([...box.querySelectorAll("i")]).toEqual([kept[1], kept[0]]);
  });
});

describe("items that differ", () => {
  it("in their parts and widths, with a part in the second element: every element is kept, and the list reorders by key", async () => {
    const { box, kept } = await wake("ek-shapes", (b) => [...b.querySelectorAll("dt, dd")]);
    const dl = box.querySelector("dl")!;
    expect(shown(dl)).toBe("<dt>a</dt><dd>Ada</dd><dt>b</dt>");
    expect([...dl.children]).toEqual(kept);
    state.name = "Linus";
    await settle();
    expect(shown(dl)).toBe("<dt>a</dt><dd>Linus</dd><dt>b</dt>");
    state.files = ["b", "a"];
    await settle();
    expect(shown(dl)).toBe("<dt>b</dt><dt>a</dt><dd>Linus</dd>");
    expect([...dl.children]).toEqual([kept[2], kept[0], kept[1]]);
    state.files = ["a", "c", "b"];
    await settle();
    expect(shown(dl)).toBe("<dt>a</dt><dd>Linus</dd><dt>c</dt><dt>b</dt>");
  });

  it("only in the keys, which hash alike: nothing reads the hash, so the nodes are kept", async () => {
    const { box, kept } = await wake("ek-collide", (b) => [...b.querySelectorAll("li")]);
    expect([...box.querySelectorAll("li")]).toEqual(kept);
    state.files = ["k261234", "k32728"];
    await settle();
    expect([...box.querySelectorAll("li")]).toEqual([kept[1], kept[0]]);
  });
});

describe("unsafe markup", () => {
  it("keeps the server's nodes, leaves them alone for the same markup and replaces them for another", async () => {
    const { p, kept } = await wake("ek-markup", (box) => box.querySelector("b"));
    expect(shown(p)).toBe("x<b>y</b>zw");
    same(p.querySelector("b"), kept);
    state.markup = "<b>y</b>z";
    await settle();
    same(p.querySelector("b"), kept);
    state.markup = "<i>n</i>";
    await settle();
    expect(shown(p)).toBe("x<i>n</i>w");
    expect(p.querySelector("b")).toBeNull();
    state.markup = "";
    await settle();
    expect(shown(p)).toBe("xw");
  });

  it("says so in development when the server drew other nodes for it", async () => {
    state.markup = "<u>other</u>";
    const box = document.createElement("div");
    box.innerHTML = pages["ek-markup"];
    document.body.append(box);
    await settle();
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining("the unsafe markup is not what the server drew")]);
    // The host is drawn afresh, from what the client holds.
    expect(shown(box.querySelector("p")!)).toBe("x<u>other</u>w");
  });
});

describe("a node the app made", () => {
  it("replaces the server's nodes in its range at the wake, and nothing else of the host is drawn again", async () => {
    const mine = document.createElement("u");
    state.node = mine;
    const { box, p, kept } = await wake("ek-node", (b) => ({
      p: b.querySelector("p"),
      text: b.querySelector("p")!.firstChild,
      i: b.querySelector("i"),
    }));
    same(p, kept.p);
    same(p.firstChild, kept.text);
    expect(shown(p)).toBe("x<u></u>w");
    same(p.querySelector("u"), mine);
    expect(box.contains(kept.i)).toBe(false);
    const other = document.createElement("s");
    state.node = other;
    await settle();
    expect(shown(p)).toBe("x<s></s>w");
  });
});

describe("a NUL in text", () => {
  it("is U+FFFD in the page, and the wake sets the NUL back as a client render has it, with no mismatch", async () => {
    const { p } = await wake("ek-nul");
    expect(p.textContent).toBe("a\0b");
    state.name = "Linus";
    await settle();
    expect(p.textContent).toBe("Linus");
  });
});

describe("a carriage return in text", () => {
  it("is a newline in the page: the wake keeps the text node and warns of nothing, and the text is set back as a client render has it", async () => {
    const { p, kept } = await wake("ek-cr", (box) => box.querySelector("p")!.firstChild);
    same(p.firstChild, kept);
    expect(p.textContent).toMatch(/^x\r?\ny$/);
    state.text = "q\rr";
    await settle();
    expect(p.textContent).toBe("q\rr");
  });
});

describe("unsafe markup in the structure of a table", () => {
  it("in a cell: the page keeps it where the server wrote it, and it is adopted", async () => {
    const { box, kept } = await wake("ek-cell", (b) => b.querySelector("td b"));
    same(box.querySelector("td b"), kept);
    state.markup = "<i>w</i>";
    await settle();
    expect(box.querySelector("td")!.innerHTML.replace(/<!--[\[\]]-->/g, "")).toBe("<i>w</i>");
  });

  it("as the rows of a table body: the rows are kept", async () => {
    const { box, kept } = await wake("ek-rows", (b) => b.querySelector("tbody tr"));
    same(box.querySelector("tbody tr"), kept);
  });
});

describe("a long list", () => {
  it("is marked in one walk of its gap, not one for each item", async () => {
    const n = 8000;
    state.words = Array.from({ length: n }, () => "x");
    const items = Array.from({ length: n }, (_, i) => `{"k":0,"g":0,"f":${i}${i < n - 1 ? ',"l":1' : ""}}`).join(",");
    const box = document.createElement("div");
    box.innerHTML = pages["ek-words"]
      .replace("<p>ab</p>", `<p>${"x".repeat(n)}</p>`)
      .replace(/"l":2,"i":\[.*?\]\}\]\}/, `"l":${n},"i":[${items}]}]}`);
    const p = box.querySelector("p")!;
    document.body.append(box);
    const start = performance.now();
    await settle();
    const took = performance.now() - start;
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([]);
    expect(box.querySelector("p")).toBe(p);
    expect(p.textContent).toBe("x".repeat(n));
    expect(took).toBeLessThan(400);
  });
});

describe("a long repeat of items without elements", () => {
  it("is marked in one walk too: each item's end is found after what is inside it", async () => {
    const n = 8000;
    const words = Array.from({ length: n }, (_, i) => String(i).padStart(4, "0"));
    state.words = words;
    const items = words
      .map((_, i) => `{"k":5,"r":0${i ? `,"f":${4 * i}` : ""},"m":0,"l":4,"q":[{"k":0,"a":[],"g":0,"f":0${i < n - 1 ? ',"l":4' : ""}}]}`)
      .join(",");
    const record = `{"k":4,"a":[0],"r":0,"m":0,"l":${4 * n},"y":[${words.map((w) => fnv1a(w)).join(",")}],"i":[${items}]}`;
    const box = document.createElement("div");
    box.innerHTML = pages["ek-bits"]
      .replace("<p>ab</p>", `<p>${words.join("")}</p>`)
      .replace(/"p":\[.*\]\}<\/script>/, `"p":[${record}]}</script>`);
    const p = box.querySelector("p")!;
    document.body.append(box);
    const start = performance.now();
    await settle();
    const took = performance.now() - start;
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([]);
    expect(box.querySelector("p")).toBe(p);
    expect(shown(p)).toBe(words.join(""));
    expect(took).toBeLessThan(400);
  });
});

describe("a record whose positions are not where the page has them", () => {
  const stale = async (mutate: (page: string) => string) => {
    const box = document.createElement("div");
    box.innerHTML = mutate(pages["ek-edges"]);
    const p = box.querySelector("p")!;
    document.body.append(box);
    await settle();
    // The host is drawn again from what the client holds, and nothing around it is touched.
    expect(box.querySelector("p")).not.toBe(p);
    expect(shown(box.querySelector("p")!)).toBe("pre hi <b>Ada</b> tail!");
    state.open = false;
    await settle();
    expect(shown(box.querySelector("p")!)).toBe("pre !");
  };

  it("is drawn again when a position is past what its gap holds", () => stale((page) => page.replace('"f":4', '"f":40')));
  it("is drawn again when a gap is not there", () => stale((page) => page.replace('"r":0,"f":4', '"r":9,"f":4')));
  it("is drawn again when a path of a part inside a range leads nowhere", () =>
    stale((page) => page.replace('"q":[{"k":0,"a":[0]', '"q":[{"k":0,"a":[5]')));
});

describe("a record that leaves out what is 0 or nothing", () => {
  it("a text whose offset is left out starts its gap", async () => {
    Object.assign(state, drawnFrom["ek-nul"]);
    const box = document.createElement("div");
    box.innerHTML = pages["ek-nul"].replace(',"f":0', "");
    const p = box.querySelector("p")!;
    document.body.append(box);
    await settle();
    expect(warn.mock.calls).toEqual([]);
    expect(box.querySelector("p")).toBe(p);
  });

  it("a range whose element count is left out holds none: its end is not where the page has it, and the host is drawn again", async () => {
    const box = document.createElement("div");
    box.innerHTML = pages["ek-edges"].replace('"m":1,', "");
    const p = box.querySelector("p")!;
    document.body.append(box);
    await settle();
    expect(box.querySelector("p")).not.toBe(p);
    expect(shown(box.querySelector("p")!)).toBe("pre hi <b>Ada</b> tail!");
  });
});
