/** Edge cases of the wiring analysis (src/vite/analyze.ts), run on a Project directly instead of through vite build. */
import { describe, it, expect, afterAll } from "vitest";
import { chmodSync, mkdirSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Project } from "../../src/vite/analyze.ts";
import { cleanup, writeProject, type Files } from "./helpers.ts";

afterAll(cleanup);

const options = { include: "src/**/*.ts", stories: "src/**/*.stories.ts", tagPrefix: "x", mode: "production" };

const view = (name: string, vm: string, body = "", decorated = false) => `
import { ${decorated ? "container, " : ""}ViewElement, html } from "@earkeep/framework";
${decorated ? `import type { ${vm} as Impl } from "./${vm}";` : ""}
export interface ${vm} { readonly text: string }
${decorated ? "@container<[typeof Impl], []>()" : ""}
export class ${name} extends ViewElement<${vm}> {
  render(vm: ${vm}) { return html\`<p>\${vm.text}</p>${body}\`; }
}`;

const base: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel", "", true),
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

describe("the sources it scans", () => {
  // The app's own filter: files that use the framework, and view models by name.
  const filter = (file: string, code: string) => code.includes("@earkeep/framework") || file.endsWith("ViewModel.ts");

  it("passes over a folder whose name matches the glob, as a test runner's screenshot folders do", () => {
    const root = writeProject(base);
    mkdirSync(join(root, "src/__screenshots__/hello.test.ts"), { recursive: true });
    for (const config of [options, { ...options, filter }]) {
      const project = new Project(root, config);
      expect(project.includes(join(root, "src/__screenshots__/hello.test.ts"))).toBe(false);
      expect(project.analysis().components.map((c) => c.tag)).toEqual(["x-hello-app"]);
    }
  });

  it("scans what the filter takes, and asks it again for a file that changed", () => {
    const root = writeProject({ ...base, "src/engine.ts": "export class Engine {}" });
    const asked: string[] = [];
    const project = new Project(root, {
      ...options,
      filter: (file, code) => (asked.push(file.slice(root.length + 1)), filter(file, code)),
    });
    expect(project.includes(join(root, "src/engine.ts"))).toBe(false);
    expect(project.includes(join(root, "src/HelloApp.ts"))).toBe(true);
    // A scan asks for no file it has asked about at the same modification time.
    asked.length = 0;
    project.scan();
    expect(asked).toEqual([]);
    // A file the filter now takes comes in; the edit is answered as a move, whatever the modification time says.
    writeFileSync(
      join(root, "src/engine.ts"),
      `import { UIElement } from "@earkeep/framework";\nexport class EngineBadge extends UIElement<{}> {}`,
    );
    utimesSync(join(root, "src/engine.ts"), 1, 1);
    project.scan();
    expect(project.includes(join(root, "src/engine.ts"))).toBe(true);
    utimesSync(join(root, "src/engine.ts"), 1, 1);
    expect(project.changed(join(root, "src/engine.ts"))).toBe(false);
    writeFileSync(join(root, "src/engine.ts"), "export class Engine {}");
    utimesSync(join(root, "src/engine.ts"), 1, 1);
    expect(project.changed(join(root, "src/engine.ts"))).toBe(true);
    expect(project.includes(join(root, "src/engine.ts"))).toBe(false);
    // A file outside the glob is no move, nor is a change to one without a filter.
    expect(project.changed(join(root, "notes.ts"))).toBe(false);
    expect(new Project(root, options).changed(join(root, "src/engine.ts"))).toBe(false);
  });

  it("takes a file deleted since the glob matched it out of the sources", () => {
    const root = writeProject(base);
    const project = new Project(root, { ...options, filter });
    unlinkSync(join(root, "src/HelloAppViewModel.ts"));
    expect(project.changed(join(root, "src/HelloAppViewModel.ts"))).toBe(true);
    expect(project.includes(join(root, "src/HelloAppViewModel.ts"))).toBe(false);
  });

  it("forgets the filter's answer for a deleted file, so one written again at the same modification time is asked anew", () => {
    const root = writeProject(base);
    const file = join(root, "src/HelloApp.ts");
    utimesSync(file, 1, 1);
    const project = new Project(root, { ...options, filter });
    expect(project.includes(file)).toBe(true);
    unlinkSync(file);
    project.scan();
    writeFileSync(file, "export class HelloApp {}");
    utimesSync(file, 1, 1);
    project.scan();
    expect(project.includes(file)).toBe(false);
  });
});

describe("tokens that name the package, not the app that builds it", () => {
  it("keys a file by its package's name and its place in it, looking above a manifest that names nothing", () => {
    const { root, project } = analyze({
      "package.json": JSON.stringify({ name: "@acme/app" }),
      "packages/files/package.json": JSON.stringify({ name: "@acme/files" }),
      "packages/files/src/model.ts": `export interface FilesModel { a: number }`,
      "packages/nameless/package.json": JSON.stringify({ private: true }),
      "packages/nameless/src/x.ts": `export interface X { a: number }`,
      "packages/broken/package.json": "{ not json",
      "packages/broken/src/y.ts": `export interface Y { a: number }`,
    });
    expect(project.fileKey(join(root, "packages/files/src/model.ts"))).toBe("@acme/files/model");
    expect(project.tokenFor(join(root, "packages/files/src/model.ts"), "FilesModel")).toBe("@acme/files/model#FilesModel");
    expect(project.fileKey(join(root, "packages/files/src/model.ts"))).toBe("@acme/files/model");
    expect(project.fileKey(join(root, "packages/nameless/src/x.ts"))).toBe("@acme/app/packages/nameless/src/x");
    expect(project.fileKey(join(root, "packages/broken/src/y.ts"))).toBe("@acme/app/packages/broken/src/y");
    expect(project.fileKey(join(root, "src/HelloApp.ts"))).toBe("@acme/app/HelloApp");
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

describe("elements a view makes itself", () => {
  const childPanel = `
import { ViewElement, container, html } from "@earkeep/framework";
export interface ChildPanelViewModel { readonly text: string }
@container<[], [ChildPanelViewModel]>()
export class ChildPanel extends ViewElement<ChildPanelViewModel> { render(vm: ChildPanelViewModel) { return html\`<i>\${vm.text}</i>\`; } }`;
  const parent = (body: string) => `
import { ViewElement, container, html } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
  open() { ${body} }
}`;

  it("count among the elements it draws, as a tag written in a template does", () => {
    const { analysis } = analyze({
      "src/ChildPanel.ts": childPanel,
      "src/HelloApp.ts": parent(`document.body.append(document.createElement("x-child-panel"));`),
    });
    // The panel's view model is something the root must provide, as if its tag were in the template.
    expect(analysis.errors.join("\n")).toMatch(/HelloApp[\s\S]*missing: ChildPanelViewModel \(its view model < x-child-panel\)/);
  });

  it("are not counted when the tag is not a literal, or is not an element of the project", () => {
    const { analysis } = analyze({
      "src/ChildPanel.ts": childPanel,
      "src/HelloApp.ts": parent(
        "const tag = String(Date.now()); document.createElement(tag); document.createElement(`x-${tag}`); document.createElement('x-none-of-ours');",
      ),
    });
    expect(analysis.errors.join("\n")).not.toContain("ChildPanel");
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
    // Clock is read as a dependency (it is named in what the view lacks); nothing else is wrong.
    expect(analysis.errors.filter((e) => !e.includes("Clock"))).toEqual([]);
    expect(
      analysis.recipes.get([...analysis.recipes.keys()].find((t) => t.endsWith("HelloAppViewModel"))!)!.deps.map((d) => d.kind),
    ).toEqual(["token", "props"]);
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
      "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel", "<x-badge-chip></x-badge-chip>", true),
    });
    expect(analysis.errors).toEqual([]);
  });
});
