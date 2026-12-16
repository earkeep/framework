/** Edge cases of the Vite plugin (src/vite/index.ts): files outside the sources, transforms, the annotations API, dev server hooks. */
import { describe, it, expect, afterAll } from "vitest";
import { join } from "node:path";
import { type Plugin } from "vite";
import { build } from "vite";
import { viteConfig, writeProject } from "./helpers.ts";
import earkeep from "../../src/vite/index.ts";
import { base, buildProject } from "./plugin_edges_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("transforming sources", () => {
  it("names the type in provide<T>(host, instance) after the host, and rejects one that is not a named interface or class", async () => {
    const code = await buildProject({
      "src/Greeting.ts": `export interface Greeting { readonly text: string }`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { entry } from "../lib/wire";
export class HelloAppViewModel implements ViewModel { text = String(entry); }`,
      "lib/wire.ts": `
import { provide } from "@earkeep/framework";
import type { Greeting } from "../src/Greeting";
export const entry = provide<Greeting>(document.body, { text: "x" });`,
    });
    expect(code).toMatch(/provide\(document\.body, "[^"]*Greeting", \{/);
    await expect(
      buildProject({
        "src/HelloAppViewModel.ts": `
import { provide } from "@earkeep/framework";
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export const entry = provide<string>(document.body, "x");
export class HelloAppViewModel implements ViewModel { text = String(entry); }`,
      }),
    ).rejects.toThrow(/provide<string>\(\) in .*HelloAppViewModel\.ts: the type argument must be a named interface or class/);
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
    expect(code).toMatch(
      /__ekObservable\(HelloAppViewModel, "HelloAppViewModel#HelloAppViewModel", \["first", ?"quoted"\](, \[[^\]]*\])?\)/,
    );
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
import { container } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
import "./ui/Chip";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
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
import { container } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${(vm.text)}\${("plain")}</p>\`; }
}`,
    });
    expect(code).toMatch(/\(__ekT0, \[\(\) => vm\.text, "plain"\]\)/);
  });

  it("compiles a template used directly as a value of another, wrapping it in a thunk", async () => {
    const code = await buildProject({
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import { container } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${html\`<i>\\\\u{zz}</i>\`}\${html\`<b>\${vm.text}</b>\`}</p>\`; }
}`,
    });
    // Before the fix the thunk's "() => (" shifted the inner template's range and the output did not parse.
    expect(code).toMatch(/\w+\(__ekT0, \[\(\) => \w+\(__ekT1, \[\]\), \(\) => \w+\(__ekT2, \[\(\) => vm\.text\]\)\]\)/);
    expect(code).toContain(String.raw`__ekT1 = compiled("<i>\\u{zz}</i>"`);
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

describe("builds, less common", () => {
  it("counts every problem it found", async () => {
    await expect(
      buildProject({
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "x"; constructor(a: Missing, b: Gone) {} }`,
      }),
    ).rejects.toThrow(/Earkeep found 2 problems/);
  });

  it("builds without lazy elements: every element in the registry, templates loading none", async () => {
    const code = await buildProject(
      {
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
const Anon = class {};
export class HelloAppViewModel implements ViewModel { text = String(new Anon()); }`,
      },
      { lazyElements: false, serverRender: false },
    );
    expect(code).toMatch(/components: \[[^\]]*HelloApp/);
  });
});

describe("code an earlier plugin changed", () => {
  it("keeps its provide<T>() calls as they are, since its text is not the file's", async () => {
    const root = writeProject({
      ...base,
      "lib/wire.ts": `
import { provide } from "@earkeep/framework";
export interface Greeting { readonly text: string }
export const entry = provide<Greeting>(document.body, { text: "x" });`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { entry } from "../lib/wire";
export class HelloAppViewModel implements ViewModel { text = String(entry); }`,
    });
    const before: Plugin = {
      name: "before",
      enforce: "pre",
      transform: (code, id) => (id.endsWith("wire.ts") ? `// changed\n${code}` : null),
    };
    const config = viteConfig(root);
    const result = await build({
      ...config,
      plugins: [before, ...(config.plugins ?? [])],
      mode: "production",
      build: { write: false, minify: false },
    });
    const code = (Array.isArray(result) ? result : [result])
      .flatMap((r) => ("output" in r ? r.output : []))
      .map((o) => ("code" in o ? o.code : ""))
      .join("\n");
    expect(code).toMatch(/provide\(document\.body, \{/);
  });
});

describe("the plugin's hooks called by hand", () => {
  type Hooks = {
    configResolved(c: object): void;
    load(this: { error(m: string): never }, id: string): string | null;
    handleHotUpdate(ctx: object): Promise<unknown>;
  };
  const ctx = {
    error: (m: string): never => {
      throw new Error(m);
    },
  };

  it("writes a registry without a root and stories for a build, and keeps the stories when their module is not loaded", async () => {
    const root = writeProject({ ...base, "index.html": "<p>no app here</p>", "src/HelloApp.stories.ts": "export const Plain = {};" });
    const plugin = earkeep() as unknown as Hooks;
    plugin.configResolved({ root, mode: "production", command: "build", isProduction: true, server: { port: 5173 } });
    expect(plugin.load.call(ctx, "\0earkeep:registry")).toContain("__ekRegistry({ components: [");
    expect(plugin.load.call(ctx, "\0earkeep:stories")).not.toContain("import.meta.hot");
    const file = join(root, "src/HelloApp.stories.ts");
    const update = await plugin.handleHotUpdate({
      file,
      read: async () => "export const Plain = {};",
      modules: [],
      server: { moduleGraph: { getModuleById: () => undefined, invalidateAll: () => {} }, ws: { send: () => {} } },
    });
    expect(update).toBeUndefined();
  });
});
