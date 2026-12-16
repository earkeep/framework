/** Elements and a page helper for the resume tests: the doc's examples as real elements, drawn through the real templates. */
import { createRenderer, type RendererOptions, type RenderResult, type ResumeBuild } from "../../src/ssr/render.ts";
import { customElements } from "../../src/ssr/install.ts";
import { HTMLElement, type ShadowRoot } from "../../src/ssr/dom/nodes.ts";
import { css, html, render, repeat } from "../../src/template.ts";
import { defineTables } from "../../src/resume/wire.ts";
import { writeState } from "../../src/server_render.ts";

/** The tables of the doc's examples (docs: the examples of the resumable render), build id 7. */
export const tables = defineTables({
  v: 7,
  tags: ["ek-hello", "ek-link", "ek-pin", "ek-summary", "ek-panel", "ek-files-list", "ek-card", "ek-table"],
});

/** Defines `tag` as an element that draws `template(this)` into itself (or its shadow root). */
export function define(tag: string, template: (el: HTMLElement) => unknown, attach?: (el: HTMLElement) => ShadowRoot) {
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        render(template(this), (attach?.(this) ?? this) as never, { host: this });
      }
    },
  );
}

const noop = () => {};

define("ek-hello", (el) => {
  const name = el.getAttribute("name") ?? "Ada";
  if (el.hasAttribute("state")) writeState({ "/::Hello": { name } });
  return html`<p>${name}</p>`;
});
define("ek-link", () => html`<a href=${"/docs"} class="link">Docs</a>`);
define("ek-summary", () => html`<h2>Hello ${"Ada"}, you have ${2} files</h2>`);
define("ek-panel", (el) => html`<section>${el.hasAttribute("closed") ? null : html`<div class="panel">${"Hi"}</div>`}</section>`);
define("ek-table", () => html`<table><tr><td>${7}</td></tr></table>`);
define(
  "ek-card",
  () => html`<h3>${"Notes"}</h3><slot></slot>`,
  (el) => {
    const root = el.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [css`h3{margin:0}` as never];
    return root;
  },
);
define("ek-pin", (el) =>
  el.parentElement?.localName === "li"
    ? html`<button @click=${noop}>Pin</button>`
    : html`<form @submit.prevent=${noop}><button @click=${noop}>Pin</button></form>`,
);
define("ek-files-list", (el) =>
  el.hasAttribute("nested")
    ? html`<ul><li><ek-pin .path=${"a.md"}></ek-pin></li></ul>`
    : html`<ul>${repeat(
        ["notes.md", "todo.md"],
        (f) => f,
        (f) => html`<li>${f}</li>`,
      )}</ul>`,
);

export const body = (page: string) => page.replace(/^[\s\S]*<body>/, "").replace(/<\/body>[\s\S]*$/, "");

/** What a test says of the build and the renderer: the tables (the doc examples' by default), the runtime entry, the development check (on by default). */
export interface ResumedOptions {
  tables?: ResumeBuild["tables"];
  entry?: string;
  check?: boolean;
}

/** Renders `markup` as a body, with the doc examples' build and the development check. */
export function resumed(markup: string, options: ResumedOptions = {}, renderer: Partial<RendererOptions> = {}): Promise<RenderResult> {
  const { tables: given, entry, ...rest } = options;
  return createRenderer({ build: { tables: given ?? tables, entry }, check: true, ...rest, ...renderer }).render({
    url: "https://app.test/",
    html: `<!doctype html><html><body>${markup}</body></html>`,
  });
}
