/** What code makes, mounts or starts, as the graph shows it (src/vite/creates.ts): `creates` edges and entry marks. */
import { describe, it, expect, afterAll } from "vitest";
import { Project } from "../../src/vite/analyze.ts";
import { buildGraph } from "../../src/vite/graph.ts";
import type { GraphData } from "../../src/graph.ts";
import { cleanup, writeProject, type Files } from "./helpers.ts";

afterAll(cleanup);

const options = {
  include: "src/**/*.ts",
  stories: "src/**/*.stories.ts",
  tagPrefix: "x",
  mode: "production",
  entries: ["pages/*.html"],
};

const element = (name: string, extra = "") => `
import { UIElement, html } from "@earkeep/framework";
export class ${name} extends UIElement<{}> { render() { return html\`<p></p>\`; } }
${extra}`;

const files: Files = {
  // Pages that start an app: a script by an address from the project's root, one beside the page, one that is not a file.
  "pages/pill.html": `<!doctype html><html><head><script type="module" src="/src/pill.ts"></script>
    <script src="https://cdn.example/x.js"></script></head><body><x-pill></x-pill><x-nothing-known></x-nothing-known></body></html>`,
  "pages/other.html": `<!doctype html><html><head><script type="module" src="../src/pill.ts?v=1"></script>
    <script type="module" src="../src/other.ts"></script><script src="../src/legacy.js"></script><img data-src="../src/never.ts"></head></html>`,
  "src/legacy.js": `window.legacy = 1;`,
  "src/pill.ts": element("PillElement"),
  "src/other.ts": `
export {};
const { startOther } = await import("./start.ts");
startOther();`,
  "src/start.ts": `import { OtherElement } from "./other_element.ts";
import { PillElement } from "./pill.ts";
export function startOther() { document.body.append(new OtherElement(), new PillElement()); }`,
  "src/other_element.ts": element("OtherElement"),
  // An element a function makes, which services call through another function.
  "src/dialog.ts": element(
    "DialogElement",
    `
function build() { return document.createElement("x-dialog"); }
export function openDialog(label: string) { const d = build(); d.setAttribute("label", label); return d; }
export const ask = (label: string) => openDialog(label);`,
  ),
  "src/toast_element.ts": element("ToastElement"),
  "src/chip_element.ts": element("ChipElement"),
  "src/badge_element.ts": element("BadgeElement"),
  "src/unused_element.ts": element("UnusedElement"),
  "src/unused.stories.ts": `
import "./unused_element.ts";
export const draws = () => document.createElement("x-unused");`,
  "src/unused.test.ts": `import { UnusedElement } from "./unused_element.ts";
export const t = () => new UnusedElement();`,
  "src/testing/fixtures.ts": `import { UnusedElement } from "../unused_element.ts";
export const u = () => new UnusedElement();`,
  "src/shell_element.ts": `
import { UIElement, html } from "@earkeep/framework";
import "./badge_element.ts";
export class ShellElement extends UIElement<{}> {
  render() { return html\`<x-badge></x-badge>\${document.createElement("x-badge")}\`; }
}`,
  "src/cache.ts": `export class Cache { items: string[] = []; }`,
  "src/doc.ts": `
export class Doc {
  static of(id: number): Doc { return new Doc(id); }
  static nothing(): number { return 1; }
  copy(): Doc { return new Doc(2); }
  constructor(readonly id: number) {}
}`,
  "src/maker.ts": `
import { Cache } from "./cache.ts";
export class Maker { static plain() { return 1; } make() { return new Cache(); } }`,
  "src/store.ts": `
import { ask } from "./dialog.ts";
import { ToastElement } from "./toast_element.ts";
import { ChipElement } from "./chip_element.ts";
import { Doc } from "./doc.ts";
import { Maker } from "./maker.ts";
import { Cache } from "./cache.ts";
import "./badge_element.ts";
import { html } from "@earkeep/framework";
function isElement(x: unknown, c: Function) { return x instanceof c; }
declare function loose(...a: unknown[]): void;
function mount(host: HTMLElement, element: new () => HTMLElement) { host.append(new element()); }
class Helper { cache() { return new Cache(); } }
const row = (n: number) => html\`<x-badge>\${n}</x-badge><x-nothing-known></x-nothing-known>\`;
export class Store {
  doc = Doc.of(1);
  other = Doc.nothing() + Maker.plain();
  made = new Maker().make();
  cache = new Helper().cache();
  constructor() {}
  open(this: Store, row: number) { ask("go"); mount(document.body, ChipElement); return [new ToastElement(), this.doc, Store.name, { ask: row }, row]; }
  rows() { return row(1); }
}
export class Plain { constructor(readonly store: Store) {} }
export class Counter { n = Doc.nothing(); }
export class Guard { is = isElement(1, ToastElement); loose = loose(1, ChipElement); }
export class Both { a = () => open1(); }
export const open1 = () => document.createElement("x-badge"), open2 = () => new ToastElement();`,
};

function graph(extra: Files = {}): { g: GraphData; root: string } {
  const root = writeProject({ ...files, ...extra });
  const g = buildGraph(new Project(root, options).analysis(), (f) => f.slice(root.length + 1), root);
  return { g, root };
}

const { g } = graph();
const id = (name: string) => g.nodes.find((n) => n.name === name)!.id;
const creates = (from: string, to: string) => g.edges.some((e) => e.kind === "creates" && e.from === id(from) && e.to === id(to));
const incoming = (name: string) => g.edges.filter((e) => e.to === id(name) && e.kind !== "implements");

describe("what code creates", () => {
  it("a class that calls a function that makes an element creates it, through the functions in between", () => {
    expect(creates("Store", "DialogElement")).toBe(true);
  });

  it("a class that makes an element with new, or hands its class to a call, creates it (GAL-28)", () => {
    expect(creates("Store", "ToastElement")).toBe(true);
    expect(creates("Store", "ChipElement")).toBe(true);
  });

  it("an html template in a function a class calls creates the elements it names (and only those the project has) (GAL-28)", () => {
    expect(creates("Store", "BadgeElement")).toBe(true);
  });

  it("a class makes a service with new, with a static factory, or through a helper class that is not a service", () => {
    expect(creates("Store", "Doc")).toBe(true);
    expect(creates("Store", "Cache")).toBe(true);
    expect(creates("Store", "Maker")).toBe(true);
    expect(creates("Maker", "Cache")).toBe(true);
  });

  it("a class that only takes another, or only mentions a static method that makes nothing, creates nothing", () => {
    expect(g.edges.filter((e) => e.kind === "creates" && e.from === id("Plain"))).toEqual([]);
    expect(creates("Store", "Store")).toBe(false);
    expect(creates("Doc", "Doc")).toBe(false);
  });

  it("a static method counts only when its own code makes the class, a class handed to a parameter that is no constructor is not mounted, and each const of one statement is told apart", () => {
    expect(creates("Counter", "Doc")).toBe(false);
    expect(creates("Guard", "ToastElement")).toBe(false);
    expect(creates("Guard", "ChipElement")).toBe(false);
    expect(creates("Both", "BadgeElement")).toBe(true);
    expect(creates("Both", "ToastElement")).toBe(false);
  });

  it("an element does not create what its template already renders (GAL-28)", () => {
    expect(g.edges.some((e) => e.kind === "renders" && e.from === id("ShellElement") && e.to === id("BadgeElement"))).toBe(true);
    expect(creates("ShellElement", "BadgeElement")).toBe(false);
  });

  it("stories, tests and testing folders create nothing (GAL-28)", () => {
    expect(incoming("UnusedElement")).toEqual([]);
    expect(g.nodes.find((n) => n.name === "UnusedElement")!.entry).toBeUndefined();
  });
});

describe("the entries (GAL-29)", () => {
  it("an element in an HTML page's body is an entry, with the page", () => {
    expect(g.nodes.find((n) => n.name === "PillElement")!.entry).toBe("pages/pill.html");
  });

  it("what a script a page loads makes, through the functions it calls, is an entry, with the script", () => {
    expect(g.nodes.find((n) => n.name === "OtherElement")!.entry).toBe("src/other.ts");
  });

  it("an element no template, container or code makes and no page starts is neither", () => {
    expect(g.nodes.find((n) => n.name === "ToastElement")!.entry).toBeUndefined();
    expect(g.nodes.filter((n) => n.entry).map((n) => n.name)).toEqual(["OtherElement", "PillElement"]);
  });

  it("the nodes with no edge into them are the entries and the unused ones", () => {
    const orphans = g.nodes.filter((n) => n.kind !== "boundary" && !g.edges.some((e) => e.to === n.id && e.kind !== "implements"));
    expect(orphans.map((n) => n.name).sort()).toEqual(
      ["Both", "Counter", "Guard", "OtherElement", "Plain", "PillElement", "ShellElement", "UnusedElement"].sort(),
    );
  });
});
