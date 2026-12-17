/** Edge cases of the Vite plugin (src/vite/index.ts): files outside the sources, transforms, the annotations API, dev server hooks. */
import { describe, it, expect, afterAll } from "vitest";
import { join } from "node:path";
import { framework, startDev, writeProject, type Files } from "./helpers.ts";
import { type EarkeepOptions } from "../../src/vite/index.ts";
import { base, buildProject } from "./plugin_edges_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("the dev server", () => {
  it("answers bad annotation requests with 400 and 500", async () => {
    const dev = await startDev(writeProject(base));
    try {
      const post = (body: string) => fetch(`${dev.url}/__earkeep/annotations`, { method: "POST", body });
      const missing = await post(JSON.stringify({ canvas: "A" }));
      expect(missing.status).toBe(400);
      expect(await missing.json()).toEqual({ error: "canvas and story are required" });
      const broken = await post("{ not json");
      expect(broken.status).toBe(500);
      expect((await broken.json()).error).toMatch(/JSON/);
    } finally {
      await dev.close();
    }
  });

  it("ignores file events before the first transform, and added files outside the sources", async () => {
    const root = writeProject({ ...base, "notes/scratch.ts": `export const x = 1;` });
    const dev = await startDev(root);
    try {
      // Nothing transformed yet, so there is no project.
      dev.watcher.emit("change", join(root, "src/HelloApp.ts"));
      await new Promise((r) => setTimeout(r, 100));
      await dev.transformRequest("/src/HelloApp.ts");
      let reloads = 0;
      const send = dev.ws.send.bind(dev.ws);
      dev.ws.send = ((payload: { type: string }) => {
        if (payload?.type === "full-reload") reloads++;
        return send(payload as never);
      }) as typeof dev.ws.send;
      dev.watcher.emit("add", join(root, "notes/scratch.ts"));
      // Declaration files and files that are not annotations are of no concern either.
      dev.watcher.emit("add", join(root, "notes/types.d.ts"));
      dev.watcher.emit("change", join(root, "notes/readme.md"));
      expect(reloads).toBe(0);
    } finally {
      await dev.close();
    }
  });

  it("hot-accepts a module that re-exports only types, not one that re-exports values", async () => {
    const dev = await startDev(
      writeProject({
        ...base,
        "src/Mixed.ts": `
export type { HelloAppViewModel as Alias } from "./HelloApp";
export class MixedModel { a = 1; }`,
        "src/Helpers.ts": `
export class HelperModel { a = 1; }
function helper() { return 1; }
export { helper };`,
      }),
    );
    try {
      expect((await dev.transformRequest("/src/Mixed.ts"))!.code).toContain("import.meta.hot.accept()");
      expect((await dev.transformRequest("/src/Helpers.ts"))!.code).not.toContain("import.meta.hot.accept()");
    } finally {
      await dev.close();
    }
  });
});

describe("rarer sources", () => {
  /** Paths to the framework's sources, so the type checker knows its Container. */
  const tsconfig = JSON.stringify({
    compilerOptions: {
      strict: true,
      paths: { "@earkeep/framework": [`${framework}index.ts`], "@earkeep/framework/*": [`${framework}*.ts`] },
    },
  });

  const withModel = (model: string, extra: Files = {}) =>
    buildProject({
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
${model}`,
      ...extra,
    });

  it("keeps a default import a class uses as a value", async () => {
    const code = await withModel(
      `
import shout from "./shout";
export class HelloAppViewModel implements ViewModel { text = shout("hello"); }`,
      { "src/shout.ts": `export default (s: string) => s.toUpperCase();` },
    );
    expect(code).toContain("toUpperCase");
  });

  it("fails the build for a constructor parameter nothing provides", async () => {
    await expect(
      withModel(`
export class HelloAppViewModel implements ViewModel {
  constructor(readonly text: string) {}
}`),
    ).rejects.toThrow(/string/);
  });
});

describe("external view models with lazy elements", () => {
  it("leaves out of the registry what only an external view model reaches, with what that depends on", async () => {
    const code = await buildProject(
      {
        "src/InfoPanel.ts": `
import { ViewElement, html } from "@earkeep/framework";
export interface InfoPanelViewModel { readonly title: string }
export class InfoPanel extends ViewElement<InfoPanelViewModel> {
  render(vm: InfoPanelViewModel) { return html\`<h2>\${vm.title}</h2>\`; }
}`,
        "src/InfoPanelViewModelImpl.ts": `
import type { InfoPanelViewModel } from "./InfoPanel";
import { Titles } from "./Titles";
export class InfoPanelViewModelImpl implements InfoPanelViewModel {
  constructor(private titles: Titles) {}
  get title() { return this.titles.first; }
}`,
        "src/Titles.ts": `export class Titles { first = "Panel"; }`,
        "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import { container } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p><x-info-panel></x-info-panel>\`; }
}`,
      },
      { lazyElements: true, external: ["InfoPanelViewModel"] },
    );
    // Neither the external view model's class nor the class it depends on is built by the registry.
    expect(code).not.toMatch(/"[^"]*InfoPanelViewModelImpl": \(c, p\)/);
    expect(code).not.toMatch(/"[^"]*Titles": \(c, p\)/);
  });
});

describe("under Vitest", () => {
  it("loads the framework through Vite, so an installed copy's virtual imports resolve", async () => {
    const { default: earkeep } = await import("../../src/vite/index.ts");
    const plugin = earkeep() as unknown as {
      config(c: object, env: { command: string }): { test: { server: { deps: { inline: string[] } }; setupFiles: string[] } };
    };
    const { test } = plugin.config({}, { command: "serve" });
    expect(test.server.deps.inline).toEqual(["@earkeep/framework"]);
    expect(test.setupFiles).toHaveLength(1);
    // A user who inlines everything keeps that: an array merged into `true` would break it.
    const all = plugin.config({ test: { server: { deps: { inline: true } } } }, { command: "serve" }) as unknown as { test: object };
    expect(all.test).not.toHaveProperty("server");
  });

  it("keys Vitest's transform cache by the project's wiring, the same while the wiring is", async () => {
    const { default: earkeep } = await import("../../src/vite/index.ts");
    const root = writeProject(base);
    const plugin = earkeep() as unknown as {
      configResolved(config: { root: string; mode: string }): void;
      configureVitest(context: { defineCacheKeyGenerator(generate: (input: { id: string }) => string | false): void }): void;
    };
    plugin.configResolved({ root, mode: "test" });
    let generate: ((input: { id: string }) => string | false) | undefined;
    plugin.configureVitest({ defineCacheKeyGenerator: (g) => (generate = g) });
    const first = generate!({ id: join(root, "src/HelloApp.ts") });
    expect(first).toMatch(/^[0-9a-f]{40}$/);
    expect(generate!({ id: join(root, "src/HelloAppViewModel.ts") })).toBe(first);
  });
});

describe("the dev server, less common", () => {
  const closers: (() => Promise<unknown>)[] = [];
  afterAll(async () => {
    for (const close of closers) await close();
  });
  async function dev(files: Files, options: EarkeepOptions = {}, extra: Parameters<typeof startDev>[2] = {}) {
    const server = await startDev(writeProject({ ...base, ...files }), options, extra);
    closers.push(() => server.close());
    return server;
  }

  it("serves no gallery when it is turned off", async () => {
    const server = await dev({}, { gallery: false });
    expect(await (await fetch(`${server.url}/__gallery`)).text()).not.toContain("<title>Gallery</title>");
  });

  it("answers 404 for an annotation that is not there, and serves the gallery without an index.html or its head", async () => {
    const server = await dev({ "index.html": "<x-hello-app></x-hello-app>" });
    expect((await fetch(`${server.url}/__earkeep/annotations/nothere`, { method: "DELETE" })).status).toBe(404);
    expect(await (await fetch(`${server.url}/__gallery`)).text()).toContain("<title>Gallery</title>");
    const { "index.html": _page, ...noPage } = base;
    const bare = await startDev(writeProject(noPage));
    closers.push(() => bare.close());
    expect((await fetch(`${bare.url}/__gallery`)).status).toBe(200);
  });

  it("transforms a module with plain statements at its top", async () => {
    const server = await dev({ "src/Side.ts": 'console.log("side");\nexport class Side { n = 0; }' });
    expect(await server.transformRequest("/src/Side.ts")).toBeTruthy();
  });
});

describe("external view models taking props, with lazy elements", () => {
  it("reaches past a parameter that takes props", async () => {
    const code = await buildProject(
      {
        "src/InfoPanel.ts": `
import { ViewElement, html } from "@earkeep/framework";
export interface InfoPanelViewModel { readonly title: string }
export class InfoPanel extends ViewElement<InfoPanelViewModel> { render(vm: InfoPanelViewModel) { return html\`<h2>\${vm.title}</h2>\`; } }`,
        "src/InfoPanelViewModelImpl.ts": `
import type { Props } from "@earkeep/framework";
import type { InfoPanelViewModel } from "./InfoPanel";
export class InfoPanelViewModelImpl implements InfoPanelViewModel { constructor(private props: Props) {} title = "x"; }`,
        "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import { container } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p><x-info-panel></x-info-panel>\`; }
}`,
      },
      { lazyElements: true, external: ["InfoPanelViewModel"] },
    );
    expect(code).not.toMatch(/"[^"]*InfoPanelViewModelImpl": \(c, p\)/);
  });
});
