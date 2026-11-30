/** Edge cases of the Vite plugin (src/vite/index.ts): files outside the sources, transforms, the annotations API, dev server hooks. */
import { describe, it, expect, afterAll } from "vitest";
import { join } from "node:path";
import { build } from "vite";
import { cleanup, framework, startDev, viteConfig, writeProject, type Files } from "./helpers.ts";
import type { EarkeepOptions } from "../../src/vite/index.ts";

afterAll(cleanup);

const base: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
  "src/HelloApp.container.ts": `export {};`,
  "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "hello"; }`,
};

async function buildProject(files: Files, options: EarkeepOptions = {}) {
  const root = writeProject({ ...base, ...files });
  const result = await build({ ...viteConfig(root, options), mode: "production", build: { write: false, minify: false } });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
  return outputs.map((o) => ("code" in o ? o.code : "")).join("\n");
}

describe("transforming sources", () => {
  it("binds value<T>() in files outside the sources, and leaves other outside files alone", async () => {
    const code = await buildProject({
      "src/Greeting.ts": `export interface Greeting { readonly text: string }`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { shout } from "../lib/util";
import { binding } from "../lib/wire";
export class HelloAppViewModel implements ViewModel { text = shout(String(binding.token)); }`,
      "lib/util.ts": `export const shout = (s: string) => s.toUpperCase();`,
      "lib/wire.ts": `
import { value } from "@earkeep/framework/di";
import type { Greeting } from "../src/Greeting";
export const binding = value<Greeting>({ text: "x" });`,
    });
    expect(code).toMatch(/value\("Greeting", \{/);
    expect(code).toContain("s.toUpperCase()");
  });

  it("rejects value<T>() with a type that is not a named interface or class", async () => {
    await expect(buildProject({
      "src/HelloAppViewModel.ts": `
import { value } from "@earkeep/framework/di";
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export const binding = value<string>("x");
export class HelloAppViewModel implements ViewModel { text = String(binding); }`,
    })).rejects.toThrow(/value<string>\(\) in .*HelloAppViewModel\.ts: the type argument must be a named interface or class/);
  });

  it("passes readonly fields to the runtime, and leaves classes extending outside classes alone", async () => {
    const code = await buildProject({
      "src/AppError.ts": `export class AppError extends Error { readonly code = 1; }`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { AppError } from "./AppError";
export class HelloAppViewModel implements ViewModel {
  text = "hello";
  readonly first = 1;
  static readonly shared = 2;
  readonly "quoted" = 3;
  error = new AppError();
}`,
    });
    expect(code).toMatch(/__ekObservable\(HelloAppViewModel, "HelloAppViewModel", \["first", ?"quoted"\](, \[[^\]]*\])?\)/);
    expect(code).not.toMatch(/__ekObservable\(AppError/);
  });

  it("leaves an abstract base of elements to the elements extending it", async () => {
    const code = await buildProject({
      "src/ui/BaseChip.ts": `
import { UIElement } from "@earkeep/framework";
export interface ChipProps { label: string }
export abstract class BaseChip extends UIElement<ChipProps> { clicks = 0; }`,
      "src/ui/Chip.ts": `
import { html } from "@earkeep/framework";
import { BaseChip, type ChipProps } from "./BaseChip";
export class Chip extends BaseChip { render({ label }: ChipProps) { return html\`<b>\${label}</b>\`; } }`,
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
import "./ui/Chip";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<x-chip label=\${vm.text}></x-chip>\`; }
}`,
    });
    // Only the concrete class is an element; the base is neither an element nor an observable model.
    expect(code).toMatch(/Chip = __ekComponent\(Chip, \{\s*"kind": "ui",\s*"tag": "x-chip",\s*"props": \{ "label": "string" \}/);
    expect(code).not.toContain("x-base-chip");
    expect(code).not.toMatch(/BaseChip = __ek/);
  });

  it("compiles parenthesized values", async () => {
    const code = await buildProject({
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p>\${(vm.text)}\${("plain")}</p>\`; }
}`,
    });
    expect(code).toMatch(/\(__ekT0, \[\(\) => vm\.text, "plain"\]\)/);
  });

  it("compiles a template used directly as a value of another, wrapping it in a thunk", async () => {
    const code = await buildProject({
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p>\${html\`<i>\\\\u{zz}</i>\`}\${html\`<b>\${vm.text}</b>\`}</p>\`; }
}`,
    });
    // Before the fix the thunk's "() => (" shifted the inner template's range and the output did not parse.
    expect(code).toMatch(/\w+\(__ekT0, \[\(\) => \w+\(__ekT1, \[\]\), \(\) => \w+\(__ekT2, \[\(\) => vm\.text\]\)\]\)/);
    expect(code).toContain(String.raw`__ekT1 = compiled("<i>\\u{zz}</i>"`);
  });
});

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

  it("serves the page unrendered when the SSR renderer cannot start", async () => {
    const dev = await startDev(writeProject(base), { ssr: { lightpanda: "/nonexistent/lightpanda" } });
    try {
      const response = await fetch(dev.url, { headers: { accept: "text/html" } });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("<x-hello-app></x-hello-app>");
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
      expect(reloads).toBe(0);
    } finally {
      await dev.close();
    }
  });

  it("hot-accepts a module that re-exports only types, not one that re-exports values", async () => {
    const dev = await startDev(writeProject({
      ...base,
      "src/Mixed.ts": `
export type { HelloAppViewModel as Alias } from "./HelloApp";
export class MixedModel { a = 1; }`,
      "src/Helpers.ts": `
export class HelperModel { a = 1; }
function helper() { return 1; }
export { helper };`,
    }));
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
  const tsconfig = JSON.stringify({ compilerOptions: { strict: true, paths: { "@earkeep/framework": [`${framework}index.ts`], "@earkeep/framework/*": [`${framework}*.ts`] } } });

  const withModel = (model: string, extra: Files = {}) =>
    buildProject({
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
${model}`,
      ...extra,
    });

  it("names the class container.load<T>() loads, and the module it is in", async () => {
    const code = await buildProject({
      "src/boot.ts": `
import type { Container } from "@earkeep/framework/di";
import type { Settings } from "./Settings";
export const settings = (container: Container): Promise<Settings> => container.load<Settings>();`,
      "src/Settings.ts": `export class Settings { theme = "dark"; }`,
      "tsconfig.json": tsconfig,
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
import { settings } from "./boot";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  static boot = settings;
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
    });
    // The bundler rewrites the dynamic import() itself; the token and the loader are the plugin's.
    expect(code).toMatch(/\.load\("Settings", \(\) =>/);
  });

  it("fails the build for container.load<T>() of a type that is not a named class or interface", async () => {
    await expect(
      buildProject({
        "src/boot.ts": `
import type { Container } from "@earkeep/framework/di";
export const settings = (container: Container) => container.load<{ theme: string }>();`,
        "tsconfig.json": tsconfig,
        "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
import { settings } from "./boot";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  static boot = settings;
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
      }),
    ).rejects.toThrow(/the type argument must be a named interface or class/);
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

describe("classes no container builds", () => {
  it("builds a project with a class whose constructor nothing could satisfy, as long as nothing asks for it", async () => {
    const code = await buildProject({
      "src/Orphan.ts": `export class Orphan { constructor(readonly name: string) {} }`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { Orphan } from "./Orphan";
export class HelloAppViewModel implements ViewModel { text = new Orphan("hello").name; }`,
    });
    expect(code).toContain("Orphan");
  });

  it("does the same with lazy elements, where each module registers how its classes are built", async () => {
    const code = await buildProject(
      {
        "src/Orphan.ts": `export class Orphan { constructor(readonly name: string) {} }`,
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { Orphan } from "./Orphan";
export class HelloAppViewModel implements ViewModel { text = new Orphan("hello").name; }`,
      },
      { lazyElements: true },
    );
    expect(code).toContain("Orphan");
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
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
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
