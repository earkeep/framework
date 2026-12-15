/** BLD-3 per app: two apps of one scan may define the same tag, since each is built with the packages it uses and
 * never with the other (src/vite/analyze.ts `scopeOf`, `componentForTag`); anything else with one tag is an error. */
import { describe, it, expect, afterAll } from "vitest";
import { Project } from "../../src/vite/analyze.ts";
import { buildGraph } from "../../src/vite/graph.ts";
import { deriveNeeds } from "../../src/vite/services.ts";
import { declarationsFile, manifestModule } from "../../src/vite/overlays.ts";
import { chrome, cleanup, startDev, writeProject, type Files } from "./helpers.ts";

afterAll(cleanup);

const options = { include: "src/**/*.ts", stories: "src/**/*.stories.ts", tagPrefix: "x", mode: "production" };

/** An app: its root view, which draws a files page whose text says which app it is. */
const app = (dir: string, root: string, text: string): Files => ({
  [`src/${dir}/${root}.ts`]: `
import { ViewElement, container, html } from "@earkeep/framework";
import type { ${root}ViewModel as Impl } from "./${root}ViewModel";
export interface ${root}ViewModel { readonly title: string }
@container<[typeof Impl], []>()
export class ${root} extends ViewElement<${root}ViewModel> {
  render(vm: ${root}ViewModel) { return html\`<h1>\${vm.title}</h1><x-files-page></x-files-page>\`; }
}`,
  [`src/${dir}/${root}ViewModel.ts`]: `
import type { ${root}ViewModel as ViewModel } from "./${root}";
export class ${root}ViewModel implements ViewModel { title = "${dir}"; }`,
  [`src/${dir}/files_page.ts`]: `
import { UIElement, html } from "@earkeep/framework";
export class FilesPage extends UIElement<{}> {
  render() { return html\`<p class="page">${text}</p>\`; }
}`,
});

const two: Files = {
  "index.html": `<!doctype html><html><body></body></html>`,
  ...app("desktop", "DesktopApp", "desktop files"),
  ...app("server", "ServerApp", "server files"),
};

const apps = (root: string) => [`${root}/src/desktop`, `${root}/src/server`];
const analyze = (files: Files, scoped = true) => {
  const root = writeProject(files);
  const project = new Project(root, { ...options, apps: scoped ? apps(root) : undefined });
  return { root, project, analysis: project.analysis() };
};
const clash = (errors: string[]) => errors.filter((e) => e.startsWith("Two elements are named"));

describe("the same tag in two apps (BLD-3)", () => {
  it("is not an error, and each app's template draws its own element", () => {
    const { analysis: a, root } = analyze(two);
    expect(clash(a.errors)).toEqual([]);
    const pages = a.components.filter((c) => c.tag === "x-files-page");
    expect(pages.map((c) => a.scopeOf(c.cls.file).slice(root.length + 1)).sort()).toEqual(["src/desktop", "src/server"]);
    const roots = a.components.filter((c) => c.cls.name.endsWith("App"));
    for (const r of roots)
      expect(a.componentForTag("x-files-page", r.cls.file)?.cls.file).toContain(
        `/src/${r.cls.name === "DesktopApp" ? "desktop" : "server"}/`,
      );
    // The graph draws each app's root to its own page, and the Needs are worked out the same way.
    const g = buildGraph(a, (f) => f.slice(root.length + 1), root);
    const renders = g.edges.filter((e) => e.kind === "renders").map((e) => [e.from, e.to].map((t) => t.split("#")[0]));
    expect(renders.sort()).toEqual([
      ["desktop/DesktopApp", "desktop/files_page"],
      ["server/ServerApp", "server/files_page"],
    ]);
    expect(() => deriveNeeds(a, false)).not.toThrow();
  });

  it("keys the manifest by tag and token only where the tag is shared", () => {
    const { analysis: a, project } = analyze(two);
    const manifest = manifestModule(a, (f) => project.fileKey(f));
    const views = JSON.parse(manifest.slice("export default ".length, -1)).views as Record<string, { children: string[] }>;
    const keys = Object.keys(views).filter((k) => k.startsWith("x-files-page"));
    expect(keys).toHaveLength(2);
    expect(keys.every((k) => k.includes("#"))).toBe(true);
    const own = Object.entries(views).filter(([, v]) => v.children.length);
    expect(own.map(([, v]) => v.children[0]).sort()).toEqual(keys.sort());
  });

  it("keys the generated declarations like the manifest, so one tag declared twice is no duplicate property", () => {
    const { analysis: a, root } = analyze(two);
    const text = declarationsFile(a, `${root}/types.d.ts`);
    const keys = [...text.matchAll(/^ {4}"([^"]+)": \{ view:/gm)].map((m) => m[1]);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((k) => k.startsWith("x-files-page"))).toHaveLength(0);
  });

  it("is an error without the apps named, as before", () => {
    const { analysis } = analyze(two, false);
    expect(clash(analysis.errors)).toHaveLength(1);
    expect(clash(analysis.errors)[0]).toMatch(/x-files-page[\s\S]*static tag/);
  });

  it("stays an error between an app and a package it uses", () => {
    const { analysis } = analyze({ ...two, ...{ "src/shared/files_page.ts": two["src/server/files_page.ts"] } });
    const errors = clash(analysis.errors);
    // Once per app: the package's element is on the page of either.
    expect(errors).toHaveLength(2);
    expect(errors.join("\n")).toContain("src/shared/files_page.ts");
  });

  it("stays an error inside one app, and inside the packages", () => {
    const inApp = analyze({ ...two, "src/desktop/more/files_page.ts": two["src/desktop/files_page.ts"] });
    expect(clash(inApp.analysis.errors)).toHaveLength(1);
    const inPackages = analyze({
      ...two,
      "src/shared/a/files_page.ts": two["src/server/files_page.ts"],
      "src/shared/b/files_page.ts": two["src/server/files_page.ts"],
    });
    // The two of the package, alone and with each app's.
    expect(clash(inPackages.analysis.errors)).toHaveLength(2);
  });

  it("is an error between two packages, with no app defining the tag", () => {
    const { analysis } = analyze({
      "index.html": two["index.html"],
      "src/shared/a/chip.ts": two["src/server/files_page.ts"].replace("FilesPage", "Chip"),
      "src/shared/b/chip.ts": two["src/server/files_page.ts"].replace("FilesPage", "Chip"),
    });
    expect(clash(analysis.errors)).toHaveLength(1);
  });

  it("resolves a tag two apps define to nothing for a file of no app, and an unknown tag to nothing", () => {
    const { analysis: a } = analyze(two);
    expect(a.componentForTag("x-files-page", "/nowhere/other.ts")).toBeUndefined();
    expect(a.componentForTag("x-nothing", "/x.ts")).toBeUndefined();
  });
});

describe("the same tag in two apps, in one dev server", () => {
  it("leaves such an element out of the module that loads every element", async () => {
    const root = writeProject({ ...two, "src/lone.ts": two["src/desktop/files_page.ts"].replace("FilesPage", "Lone") });
    const server = await startDev(root, { appFolders: ["src/desktop", "src/server"] });
    try {
      const loaded = await server.environments.client.pluginContainer.load("\0earkeep:elements");
      const code = typeof loaded === "string" ? loaded : (loaded?.code ?? "");
      expect(code).toContain("lone.ts");
      expect(code).toContain("DesktopApp.ts");
      expect(code).not.toContain("files_page.ts");
    } finally {
      await server.close();
    }
  });

  it("loads each app's own element by its template, on the page of its app", async () => {
    const files = {
      ...two,
      "desktop.html": `<!doctype html><html><body><x-desktop-app></x-desktop-app><script type="module" src="/src/desktop/main.ts"></script></body></html>`,
      "server.html": `<!doctype html><html><body><x-server-app></x-server-app><script type="module" src="/src/server/main.ts"></script></body></html>`,
      "src/desktop/main.ts": `import "./DesktopApp.ts";`,
      "src/server/main.ts": `import "./ServerApp.ts";`,
    };
    const root = writeProject(files);
    const server = await startDev(root, { lazyElements: true, appFolders: ["src/desktop", "src/server"] });
    try {
      for (const [page, text] of [
        ["desktop.html", "desktop files"],
        ["server.html", "server files"],
      ]) {
        const tab = await (await chrome()).newPage();
        const errors: string[] = [];
        tab.on("pageerror", (e) => errors.push(e.message));
        await tab.goto(`${server.url}/${page}`);
        await tab.waitForSelector("x-files-page .page");
        expect(await tab.textContent("x-files-page")).toBe(text);
        expect(errors).toEqual([]);
        await tab.close();
      }
    } finally {
      await server.close();
    }
  });
});
