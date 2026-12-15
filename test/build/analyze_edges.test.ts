/** Edge cases of the wiring analysis (src/vite/analyze.ts), run on a Project directly instead of through vite build. */
import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Project } from "../../src/vite/analyze.ts";
import { writeProject } from "./helpers.ts";
import { options, base, analyze } from "./analyze_edges_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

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
