/**
 * What the range examples draw (SSR-25): one template for each, written against a state object so that the server draws it
 * from plain values (`test/ssr/resume_ranges.test.ts`) and the browser's element from a reactive one
 * (`resume_ranges.test.ts`), through the same templates. The pages the server writes for them are in `resume_range_pages.ts`.
 */
import { html, repeat, unsafeHTML, type Template } from "../../../src/template.ts";

export interface RangeState {
  words: string[];
  open: boolean;
  name: string;
  count: number;
  files: string[];
  markup: string;
  node: Node;
  text: string;
}

export const initial = (): RangeState => ({
  words: ["a", "b"],
  open: true,
  name: "Ada",
  count: 2,
  files: ["a", "b"],
  markup: "<b>y</b>z",
  node: document.createElement("i"),
  text: "x",
});

export const templates = {
  /** A list of text items, which the parser makes one text node of. */
  "ek-words": (s: RangeState) => html`<p>${s.words}</p>`,
  /** A list of items of every kind: text, a template, nothing and a list of its own. */
  "ek-mix": (s: RangeState) => html`<p>${["a", html`<b>${s.name}</b>`, null, [s.name, "d"]]}</p>`,
  /** A branch with text at its edges, in the middle of a text. */
  "ek-edges": (s: RangeState) => html`<p>pre ${s.open ? html`hi <b>${s.name}</b> tail` : null}!</p>`,
  /** A branch that is all text, and a text part at its top. */
  "ek-bare": (s: RangeState) => html`<p>${s.open ? html`hello ${s.name}` : null}</p>`,
  /** A comment between two text parts, and in a branch. */
  "ek-comment": (s: RangeState) =>
    html`<p>${s.name}<!-- c -->${s.count}</p><section>${s.open ? html`<b></b><!-- c --><i>${s.name}</i>` : null}</section>`,
  /** Items of different shapes, with parts in the second element. */
  "ek-shapes": (s: RangeState) =>
    html`<dl>${repeat(
      s.files,
      (f) => f,
      (f) => (f === "a" ? html`<dt>${f}</dt><dd>${s.name}</dd>` : html`<dt>${f}</dt>`),
    )}</dl>`,
  /** Items with text at their edges. */
  "ek-tails": (s: RangeState) =>
    html`<p>${repeat(
      s.files,
      (f) => f,
      (f) => html`hi <b>${f}</b> tail`,
    )}</p>`,
  /** Keys that hash alike. */
  "ek-collide": (s: RangeState) =>
    html`<ul>${repeat(
      s.files,
      (f) => f,
      (f) => html`<li>${f}</li>`,
    )}</ul>`,
  /** Unsafe markup, between text. */
  "ek-markup": (s: RangeState) => html`<p>x${unsafeHTML(s.markup)}w</p>`,
  /** A node the app made. */
  "ek-node": (s: RangeState) => html`<p>x${s.node}w</p>`,
  /** A text with a NUL. */
  "ek-nul": (s: RangeState) => html`<p>${s.name}</p>`,
  /** A text part in a gap of its own inside a branch, after an element. */
  "ek-later": (s: RangeState) => html`<p>pre ${s.open ? html`<b></b>${s.name} tail` : null}</p>`,
  /** An item with a part deeper than its first element's children, and a binding beside it. */
  "ek-deep": (s: RangeState) =>
    html`<ul>${repeat(
      s.files,
      (f) => f,
      (f) => html`<li><b class=${f}>${f}</b></li>`,
    )}</ul>`,
  /** A repeat that starts in the middle of a gap, inside a branch. */
  "ek-midrepeat": (s: RangeState) =>
    html`<p>pre ${
      s.open
        ? html`${repeat(
            s.files,
            (f) => f,
            (f) => html`<b>${f}</b>`,
          )}`
        : null
    }</p>`,
  /** A host that draws a list, and one that draws a repeat, and nothing else. */
  "ek-rootlist": (s: RangeState) => s.words as unknown as Template,
  "ek-rootrepeat": (s: RangeState) =>
    repeat(
      s.files,
      (f) => f,
      (f) => html`<i>${f}</i>`,
    ),
  /** A text with a newline a page writes as CR LF, and as a lone CR. */
  "ek-cr": (s: RangeState) => html`<p>${s.text}</p>`,
  /** Unsafe markup in a table cell, and as the rows of a table body: a parser keeps them where they stand. */
  "ek-cell": (s: RangeState) => html`<table><tbody><tr><td>${unsafeHTML(s.markup)}</td></tr></tbody></table>`,
  "ek-rows": (s: RangeState) => html`<table><tbody>${unsafeHTML("<tr><td>" + s.name + "</td></tr>")}</tbody></table>`,
  /** A repeat whose items are only text: each item is a range of its own with no element. */
  "ek-bits": (s: RangeState) =>
    html`<p>${repeat(
      s.words,
      (w) => w,
      (w) => html`${w}`,
    )}</p>`,
} as const;

export const tags = Object.keys(templates) as (keyof typeof templates)[];

/** What the server drew some of them from, where it is not the initial state. */
export const drawnFrom: Partial<Record<(typeof tags)[number], Partial<RangeState>>> = {
  "ek-collide": { files: ["k32728", "k261234"] },
  "ek-nul": { name: "a\0b" },
  "ek-cr": { text: "x\r\ny" },
};
