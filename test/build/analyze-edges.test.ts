/** Edge cases of the wiring analysis (src/vite/analyze.ts), run on a Project directly instead of through vite build. */
import { describe, it, expect, afterAll } from "vitest";
import { chmodSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { Project } from "../../src/vite/analyze.ts";
import { cleanup, writeProject, type Files } from "./helpers.ts";

afterAll(cleanup);

const options = { include: "src/**/*.ts", stories: "src/**/*.stories.ts", tagPrefix: "x", mode: "production" };

const view = (name: string, vm: string, body = "", extra = "") => `
import { ViewElement, html } from "@earkeep/framework";
${extra}
export interface ${vm} { readonly text: string }
export class ${name} extends ViewElement<${vm}> {
  ${extra.includes("* as container") ? "static container = container;" : ""}
  render(vm: ${vm}) { return html\`<p>\${vm.text}</p>${body}\`; }
}`;

const base: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel", "", `import * as container from "./HelloApp.container";`),
  "src/HelloApp.container.ts": `export {};`,
  "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "hello"; }`,
};

function analyze(files: Files, drop: string[] = []) {
  const all = { ...base, ...files };
  for (const d of drop) delete all[d];
  const root = writeProject(all);
  const project = new Project(root, options);
  return { root, project, analysis: project.analysis() };
}

describe("files and tokens", () => {
  it("goes on with its own settings when the project's tsconfig.json cannot be read", () => {
    const root = writeProject({ ...base, "tsconfig.json": "{}" });
    chmodSync(join(root, "tsconfig.json"), 0o000);
    try {
      const project = new Project(root, options);
      expect(project.analysis().components.map((c) => c.tag)).toContain("x-hello-app");
    } finally {
      chmodSync(join(root, "tsconfig.json"), 0o644);
    }
  });

  it("reads the project's tsconfig.json", () => {
    const { analysis } = analyze({ "tsconfig.json": JSON.stringify({ compilerOptions: { strict: false, experimentalDecorators: true } }) });
    expect(analysis.errors).toEqual([]);
  });

  it("tolerates a tsconfig.json it cannot parse", () => {
    const { analysis } = analyze({ "tsconfig.json": "{ not json" });
    expect(analysis.errors).toEqual([]);
  });

  it("adds a file outside include once, and ignores files it already has", () => {
    const { root, project } = analyze({ "lib/extra.ts": `export interface Extra { a: number }` });
    const program = project.program();
    project.addFile(join(root, "src/HelloApp.ts"));
    expect(project.program()).toBe(program);
    project.addFile(join(root, "lib/extra.ts"));
    const withExtra = project.program();
    expect(withExtra).not.toBe(program);
    expect(withExtra.getSourceFile(join(root, "lib/extra.ts"))).toBeTruthy();
    project.addFile(join(root, "lib/extra.ts"));
    expect(project.program()).toBe(withExtra);
  });

  it("keys files in packages, the TypeScript lib, and outside the sources", () => {
    const { root, project } = analyze({});
    expect(project.fileKey(join(root, "node_modules/some-pkg/dist/index.d.ts"))).toBe("npm:some-pkg/dist/index");
    expect(project.fileKey("/x/node_modules/typescript/lib/lib.dom.d.ts")).toBe("npm:typescript/lib/lib.dom");
    expect(project.fileKey("/opt/typescript/lib/lib.es5.d.ts")).toBe("global");
    expect(project.tokenFor("/opt/typescript/lib/lib.es5.d.ts", "Date")).toBe("global#Date");
    expect(project.fileKey(join(root, "lib/util.ts"))).toBe("lib/util");
  });
});

describe("types it cannot bind", () => {
  it("reports untyped parameters, type parameters and Lazy or Factory of an unnamed type", () => {
    const { analysis } = analyze({
      "src/HelloAppViewModel.ts": `
import type { Lazy, Factory } from "@earkeep/framework/di";
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel<T> implements ViewModel {
  text = "hello";
  // @ts-ignore
  constructor(untyped, generic: T, lazy: Lazy<string>, factory: Factory<{ a: number }>) {}
}`,
    });
    const errors = analysis.errors.join("\n");
    expect(errors).toContain("an untyped parameter");
    expect(errors).toContain("of type T.");
    expect(errors).toContain("of type Lazy<string>");
    expect(errors).toContain("of type Factory<{ a: number }>");
  });

  it("requires a named ViewModel interface", () => {
    const { analysis } = analyze({
      "src/LooseView.ts": `
import { ViewElement, html } from "@earkeep/framework";
export class LooseView extends ViewElement<{ text: string }> { render() { return html\`\`; } }`,
    });
    expect(analysis.errors.join("\n")).toContain("View element LooseView (src/LooseView.ts) must name its ViewModel interface");
  });
});

describe("tags", () => {
  it("drop a trailing View or Element from the class name", () => {
    const { analysis } = analyze({
      "src/todo.ts": `
import { UIElement, ViewElement, html } from "@earkeep/framework";
export interface TodoListViewModel { text: string }
export class TodoListView extends ViewElement<TodoListViewModel> { render() { return html\`\`; } }
export class TagChipElement extends UIElement { render() { return html\`\`; } }
export class Element extends UIElement { render() { return html\`\`; } }`,
    });
    const tags = Object.fromEntries(analysis.components.map((c) => [c.cls.name, c.tag]));
    expect(tags).toMatchObject({ TodoListView: "x-todo-list", TagChipElement: "x-tag-chip", Element: "x-element" });
    expect(analysis.errors.join("\n")).not.toContain("one word");
  });
});

describe("classes", () => {
  it("leaves out abstract and unexported classes, and classes extending something outside the sources", () => {
    const { analysis } = analyze({
      "src/models.ts": `
export abstract class BaseModel { start() {} }
class Hidden {}
export class AppError extends Error {}
export class Uses { constructor(readonly hidden: Hidden) {} }`,
    });
    const tokens = [...analysis.recipes.keys()];
    expect(tokens).not.toContain("models#BaseModel");
    expect(tokens).not.toContain("models#Hidden");
    expect(tokens).not.toContain("models#AppError");
    expect(analysis.classes.find((c) => c.name === "AppError")!.extendsOther).toBe(true);
  });

  it("requires a component class to be exported", () => {
    const { analysis } = analyze({
      "src/ui/Badge.ts": `
import { UIElement, html } from "@earkeep/framework";
class Badge extends UIElement { render() { return html\`\`; } }
export const used = Badge;`,
    });
    expect(analysis.errors.join("\n")).toContain("Badge (src/ui/Badge.ts) must be exported");
  });

  it("requires static container to be a namespace import", () => {
    const { analysis } = analyze({
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
const container = {};
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
    });
    expect(analysis.errors.join("\n")).toContain("HelloApp: static container must be a module imported with");
  });

  it("reports a container module it cannot find", () => {
    const { analysis } = analyze({
      "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel", "", `import * as container from "./Missing.container";`),
    });
    expect(analysis.errors.join("\n")).toContain("Container module src/Missing.container.ts is not in the scanned sources (include).");
  });
});

describe("providers", () => {
  it("binds function declarations, re-exports and inferred return types, and skips other exports", () => {
    const { analysis, root } = analyze({
      "src/Greeting.ts": `
export interface Greeting { readonly text: string }
export class Clock { now() { return 0; } }
export type Settings = { readonly lang: string };`,
      "src/providers.ts": `
import type { Greeting } from "./Greeting";
export const reexported = (): Greeting => ({ text: "hi" });`,
      "src/HelloApp.container.ts": `
import { Clock, type Greeting, type Settings } from "./Greeting";
export { reexported } from "./providers";
export function declared(): Greeting { return { text: "hello" }; }
export const clock = () => new Clock();
export const settings = () => ({ lang: "en" }) as Settings;
export const notAProvider = 42;`,
    });
    const container = analysis.containers.get(join(root, "src/HelloApp.container.ts"))!;
    expect(container.providers.map((p) => [p.name, p.token]).sort()).toEqual([
      ["clock", "Greeting#Clock"],
      ["declared", "Greeting"],
      ["reexported", "Greeting"],
      ["settings", "Greeting#Settings"],
    ]);
    expect(analysis.errors.join("\n")).toContain("Two providers for Greeting");
  });

  it("builds startable classes eagerly, also when a provider makes one that takes props", () => {
    const { analysis, root } = analyze({
      "src/HelloApp.ts": view(
        "HelloApp",
        "HelloAppViewModel",
        "<x-list-panel></x-list-panel><x-item-row></x-item-row>",
        `import * as container from "./HelloApp.container";`,
      ),
      "src/ListPanel.ts": view("ListPanel", "ListPanelViewModel", "<x-item-row></x-item-row>"),
      "src/ListPanelViewModel.ts": `
import type { ListPanelViewModel as VM } from "./ListPanel";
export class ListPanelViewModel implements VM { text = ""; }`,
      "src/ItemRow.ts": view("ItemRow", "ItemRowViewModel"),
      "src/ItemRowViewModel.ts": `
import type { ItemRowViewModel as VM } from "./ItemRow";
import type { Ticker } from "./Ticker";
export class ItemRowViewModel implements VM { text = ""; constructor(readonly ticker: Ticker) {} }`,
      "src/Ticker.ts": `
import type { Props } from "@earkeep/framework";
export class Ticker { constructor(readonly props: Props<{ every: number }>) {} start() {} }`,
      "src/HelloApp.container.ts": `
import { Ticker } from "./Ticker";
export const ticker = (): Ticker => new Ticker({ every: 1 });`,
    });
    expect(analysis.containers.get(join(root, "src/HelloApp.container.ts"))!.eager).toEqual(["Ticker"]);
  });
});

describe("the root element", () => {
  it("has none without index.html, or when no element in it is a component", () => {
    expect(analyze({}, ["index.html"]).analysis.root).toBeNull();
    expect(
      analyze({ "index.html": `<!doctype html><html><body><x-nothing></x-nothing><main></main></body></html>` }).analysis.root,
    ).toBeNull();
  });

  it("skips custom elements that are not components", () => {
    const { analysis } = analyze({ "index.html": `<html><body><x-other-thing></x-other-thing><x-hello-app></x-hello-app></body></html>` });
    expect(analysis.root?.tag).toBe("x-hello-app");
  });
});

describe("less common sources", () => {
  const vmFile = (name: string, vm: string, ctor: string, imports = "") => `
import type { ${vm} as ViewModel } from "./${name}";
${imports}
export class ${vm} implements ViewModel { text = "x"; constructor(${ctor}) {} }`;

  it("scans from the project's root when the include has no folder of its own", () => {
    const root = writeProject(base);
    const project = new Project(root, { ...options, include: "**/*.ts" });
    expect(project.analysis().components.map((c) => c.tag)).toContain("x-hello-app");
  });

  it("goes on when a source file it scanned is deleted", () => {
    const { root, project } = analyze({ "src/Extra.ts": "export const extra = 1;" });
    unlinkSync(join(root, "src/Extra.ts"));
    project.changed(join(root, "src/Extra.ts"));
    expect(project.analysis().errors).toEqual([]);
  });

  it("reports a parameter of a type it cannot find, once though it is taken twice", () => {
    const { analysis } = analyze({ "src/HelloAppViewModel.ts": vmFile("HelloApp", "HelloAppViewModel", "a: Missing, b: Missing") });
    expect(analysis.errors.filter((e) => e.includes("Missing"))).toHaveLength(1);
  });

  it("reads a type named through a namespace, and Props with no type of its own", () => {
    const { analysis } = analyze({
      "src/models.ts": "export class Clock { now = 0; }",
      "src/HelloAppViewModel.ts": vmFile(
        "HelloApp",
        "HelloAppViewModel",
        "clock: models.Clock, props: Props",
        `import * as models from "./models";\nimport type { Props } from "@earkeep/framework";`,
      ),
    });
    expect(analysis.errors).toEqual([]);
    expect(
      analysis.recipes.get([...analysis.recipes.keys()].find((t) => t.endsWith("HelloAppViewModel"))!)!.deps.map((d) => d.kind),
    ).toEqual(["token", "props"]);
  });

  it("links one container module to the two views that share it", () => {
    const { analysis } = analyze({
      "src/OtherApp.ts": view("OtherApp", "OtherAppViewModel", "", `import * as container from "./HelloApp.container";`),
      "src/OtherAppViewModel.ts": `
import type { OtherAppViewModel as ViewModel } from "./OtherApp";
export class OtherAppViewModel implements ViewModel { text = "other"; }`,
    });
    expect([...analysis.containers.values()][0].linkedBy.map((c) => c.cls.name).sort()).toEqual(["HelloApp", "OtherApp"]);
  });

  it("reports a container module imported by a .ts path that is not there", () => {
    const { analysis } = analyze({
      "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel", "", `import * as container from "./Gone.container.ts";`),
    });
    expect(analysis.errors.join("\n")).toMatch(/Gone\.container\.ts/);
  });

  it("takes a container module that exports nothing as one with no providers", () => {
    const { analysis } = analyze({ "src/HelloApp.container.ts": "" });
    expect([...analysis.containers.values()][0].providers).toEqual([]);
  });

  it("orders stories by the exported names it can read, and finds the root in a page without a body tag", () => {
    const { analysis } = analyze({
      "index.html": "<x-hello-app></x-hello-app>",
      "src/HelloApp.stories.ts": `const pair = { a: {}, b: {} };\nexport const { a } = pair;\nexport const Plain = {};`,
    });
    expect(analysis.root?.tag).toBe("x-hello-app");
    expect(analysis.stories[0].order).toEqual(["Plain"]);
  });

  it("follows a UI element's default and namespace imports, and a provider that takes props", () => {
    const { analysis } = analyze({
      "src/ui/BadgeChip.ts": `
import { UIElement, html } from "@earkeep/framework";
import shout from "./shout";
import * as words from "./words";
export class BadgeChip extends UIElement { render() { return html\`<b>\${shout(words.hi)}</b><x-not-ours></x-not-ours>\`; } }`,
      "src/ui/shout.ts": "export default (s: string) => s.toUpperCase();",
      "src/ui/words.ts": "export const hi = 'hi';",
      "src/HelloApp.ts": view(
        "HelloApp",
        "HelloAppViewModel",
        "<x-badge-chip></x-badge-chip>",
        `import * as container from "./HelloApp.container";`,
      ),
      "src/HelloApp.container.ts": `
import type { Props } from "@earkeep/framework";
export class Settings { theme = "dark"; }
export const settings = (props: Props): Settings => new Settings();`,
    });
    expect(analysis.errors).toEqual([]);
  });
});
