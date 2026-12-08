import { describe, it, expect } from "vitest";
import { planStrings } from "@earkeep/framework/template";
import { planMarkup } from "@earkeep/framework/vite/plan";
import { scan } from "@earkeep/framework/scan";

/** The static strings of a tagged template, as `html` receives them. */
const strings = (s: TemplateStringsArray, ..._values: unknown[]) => [...s];
const x = 0;

// Markup where a string-level pass would go wrong: the parser adds, moves or drops nodes.
const cases: Record<string, string[]> = {
  text: strings`<p>${x}</p>`,
  "text between siblings": strings`<p>a ${x} <b>${x}</b> c</p>`,
  attributes: strings`<a href=${x} class="a ${x} b" ?hidden=${x} .value=${x} @click=${x}>${x}</a>`,
  "several roots": strings`<p>${x}</p><p>${x}</p>`,
  "text at the root": strings`a ${x} b`,
  indentation: strings`
    <ul>
      <li>${x}</li>
    </ul>
  `,
  "a table without tbody": strings`<table><tr><td>${x}</td><td class=${x}>${x}</td></tr></table>`,
  "rows on their own": strings`<tr class=${x}><td>${x}</td></tr>`,
  "table indentation": strings`<table>
      <tr>
        <td>${x}</td>
      </tr>
    </table>`,
  "a select": strings`<select .value=${x}>
      <option value=${x}>${x}</option>
    </select>`,
  "an unclosed paragraph": strings`<p>${x}<div>${x}</div>`,
  "void elements": strings`<input value=${x}><br><img src=${x}>${x}`,
  "pre keeps its first line break": strings`<pre>
${x}</pre>`,
  entities: strings`<p title="a &amp; ${x}">&lt;${x}&gt; &nbsp;</p>`,
  comments: strings`<!-- ${x} --><p>${x}</p><!-- note -->`,
  svg: strings`<svg viewBox=${x}><path d=${x}></path><foreignObject>${x}</foreignObject></svg>`,
  "a nested template": strings`<template><p>${x}</p></template><p>${x}</p>`,
  "a custom element": strings`<x-item .item=${x} @select=${x}></x-item>`,
  spreads: strings`<li ${x} class="a" ?hidden=${x} .Foo=${x} @click=${x} ${x} title=${x}>${x}</li>`,
};

// happy-dom's parser skips some of these fixes (no implied <tbody>), so only a real browser is the reference.
const happyDom = navigator.userAgent.includes("HappyDOM");

describe("planning a template at build time", () => {
  for (const [name, s] of Object.entries(cases)) {
    it.skipIf(happyDom)(`matches the page's own parser: ${name}`, () => {
      expect(planMarkup(scan(s))).toEqual(planStrings(s));
    });
  }
});

describe("planning a spread", () => {
  it("names, after the dots, the attributes and bindings later in the tag, which win over it", () => {
    const planned = planMarkup(scan(strings`<li ${x} class="a" ?hidden=${x} .Foo=${x} @click=${x} ${x} TITLE=${x} ${x}></li>`));
    expect(planned.parts.map((p) => p[3])).toEqual([
      "...class hidden foo click title",
      "?hidden",
      ".Foo",
      "@click",
      "...title",
      "TITLE",
      "...",
    ]);
    expect(planned.html).toBe('<li class="a"></li>');
  });
});
