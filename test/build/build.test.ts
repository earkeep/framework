import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import earkeep from "../../src/vite/index.ts";

const framework = fileURLToPath(new URL("../../src/", import.meta.url));
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

type Files = Record<string, string>;

const view = (name: string, vm: string, extra = "") => `
import { ViewElement, html } from "@earkeep/framework";
${extra}
export interface ${vm} { readonly text: string }
export class ${name} extends ViewElement<${vm}> {
  ${extra.includes("container") ? "static container = container;" : ""}
  render(vm: ${vm}) { return html\`<p>\${vm.text}</p>\`; }
}`;

/** A minimal app: <x-hello-app> with a container and a ViewModel. Cases add or replace files. */
const base: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel", `import * as container from "./HelloApp.container";`),
  "src/HelloApp.container.ts": `export {};`,
  "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "hello"; }`,
};

async function buildProject(files: Files, options: { mode?: string; minify?: boolean; external?: string[]; serverRender?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "earkeep-build-"));
  dirs.push(root);
  for (const [path, content] of Object.entries({ ...base, ...files })) {
    if (content === "") continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: options.mode ?? "production",
    resolve: {
      alias: [
        { find: /^@earkeep\/framework$/, replacement: `${framework}index.ts` },
        { find: /^@earkeep\/framework\/(.*)$/, replacement: `${framework}$1.ts` },
      ],
    },
    plugins: [earkeep({ external: options.external, serverRender: options.serverRender })],
    build: { write: false, minify: options.minify ?? false },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
  const code = outputs.map((o) => ("code" in o ? o.code : String(o.source))).join("\n");
  const html = outputs
    .filter((o) => o.fileName.endsWith(".html"))
    .map((o) => ("source" in o ? String(o.source) : ""))
    .join("\n");
  return { code, html };
}

describe("a project that builds", () => {
  it("adds the script that defines every element to index.html", async () => {
    const { html, code } = await buildProject({});
    expect(html).toMatch(/<script type="module"[^>]*src="[^"]+\.js"/);
    expect(code).toContain("x-hello-app");
  });

  it("keeps tag names in a minified build", async () => {
    const { code } = await buildProject({}, { minify: true });
    expect(code).toMatch(/["'`]x-hello-app["'`]/);
  });

  it("does not count classes in stories, tests and testing/ folders as implementations", async () => {
    await expect(
      buildProject({
        "src/HelloApp.stories.ts": `
import type { HelloAppViewModel } from "./HelloApp";
export class StoryViewModel implements HelloAppViewModel { text = "story"; }`,
        "src/testing/FakeViewModel.ts": `
import type { HelloAppViewModel } from "../HelloApp";
export class FakeViewModel implements HelloAppViewModel { text = "fake"; }`,
        "src/HelloApp.test.ts": `
import type { HelloAppViewModel } from "./HelloApp";
export class TestViewModel implements HelloAppViewModel { text = "test"; }`,
      }),
    ).resolves.toBeDefined();
  });

  it("layers <Name>.<mode>.container.ts over the base container in that mode", async () => {
    const files = {
      "src/types.ts": `export interface Greeting { text: string }`,
      "src/HelloApp.container.ts": `import type { Greeting } from "./types"; export const greeting = (): Greeting => ({ text: "BASE-GREETING" });`,
      "src/HelloApp.e2e.container.ts": `import type { Greeting } from "./types"; export const greeting = (): Greeting => ({ text: "E2E-GREETING" });`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import type { Greeting } from "./types";
export class HelloAppViewModel implements ViewModel {
  constructor(private greeting: Greeting) {}
  get text() { return this.greeting.text; }
}`,
    };
    expect((await buildProject(files, { mode: "e2e" })).code).toContain("E2E-GREETING");
    expect((await buildProject(files)).code).not.toContain("E2E-GREETING");
  });
});

describe("a client build leaves out what it does not use", () => {
  it("the template scanner, when every template is compiled", async () => {
    const { code } = await buildProject({}, { minify: true });
    expect(code).not.toContain("are not supported");
  });

  it("the template planner, when every template is compiled", async () => {
    const { code } = await buildProject({}, { minify: true });
    // The elements whose indentation the planner drops.
    expect(code).not.toContain("datalist");
  });

  it("hot updates", async () => {
    const { code } = await buildProject({}, { minify: true });
    // The keys hot updates swap classes under.
    expect(code).not.toMatch(/`(element|class):\$\{/);
  });

  it("but keeps server rendering by default", async () => {
    const { code } = await buildProject({}, { minify: true });
    expect(code).toContain("earkeep-state");
    expect(code).toContain("expected nothing");
  });

  it("and leaves it out with serverRender: false", async () => {
    const { code } = await buildProject({}, { minify: true, serverRender: false });
    expect(code).not.toContain("earkeep-state");
    expect(code).not.toContain("data-earkeep-render");
    expect(code).not.toContain("expected nothing");
    expect(code).not.toContain("pending-task");
  });

  it("tells other plugins whether the app is ever rendered on the server", () => {
    const api = (o: { serverRender?: boolean }) => (earkeep(o) as unknown as { api: { serverRender: boolean } }).api.serverRender;
    expect(api({})).toBe(true);
    expect(api({ serverRender: false })).toBe(false);
  });
});

describe("wiring errors are build errors", () => {
  it("an interface with no implementation", async () => {
    await expect(buildProject({ "src/HelloAppViewModel.ts": "" })).rejects.toThrow(/HelloAppViewModel[\s\S]*no implementation/i);
  });

  it("but not one named external, which an ancestor provides as the page runs", async () => {
    await expect(buildProject({ "src/HelloAppViewModel.ts": "" }, { external: ["HelloAppViewModel"] })).resolves.toBeDefined();
  });

  it("nor one under an external prefix", async () => {
    await expect(buildProject({ "src/HelloAppViewModel.ts": "" }, { external: ["Hello*"] })).resolves.toBeDefined();
  });

  it("an interface with two implementations and no provider, listing them", async () => {
    await expect(
      buildProject({
        "src/OtherViewModel.ts": `
import type { HelloAppViewModel } from "./HelloApp";
export class OtherViewModel implements HelloAppViewModel { text = "other"; }`,
      }),
    ).rejects.toThrow(/HelloAppViewModel[\s\S]*HelloAppViewModel[\s\S]*OtherViewModel|OtherViewModel[\s\S]*HelloAppViewModel/);
  });

  it("two implementations are fine with a provider that chooses one", async () => {
    await expect(
      buildProject({
        "src/OtherViewModel.ts": `
import type { HelloAppViewModel } from "./HelloApp";
export class OtherViewModel implements HelloAppViewModel { text = "other"; }`,
        "src/HelloApp.container.ts": `
import type { HelloAppViewModel } from "./HelloApp";
import { OtherViewModel } from "./OtherViewModel";
export const vm = (impl: OtherViewModel): HelloAppViewModel => impl;`,
      }),
    ).resolves.toBeDefined();
  });

  it("a dependency cycle, showing the chain and suggesting Lazy", async () => {
    await expect(
      buildProject({
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { ChickenModel } from "./cycle";
export class HelloAppViewModel implements ViewModel { text = "x"; constructor(private c: ChickenModel) {} }`,
        "src/cycle.ts": `
export class ChickenModel { constructor(private egg: EggModel) {} }
export class EggModel { constructor(private chicken: ChickenModel) {} }`,
      }),
    ).rejects.toThrow(/cycle[\s\S]*ChickenModel[\s\S]*EggModel[\s\S]*Lazy/i);
  });

  it("a Lazy dependency breaks the cycle", async () => {
    await expect(
      buildProject({
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { ChickenModel } from "./cycle";
export class HelloAppViewModel implements ViewModel { text = "x"; constructor(private c: ChickenModel) {} }`,
        "src/cycle.ts": `
import type { Lazy } from "@earkeep/framework/di";
export class ChickenModel { constructor(private egg: Lazy<EggModel>) {} }
export class EggModel { constructor(private chicken: ChickenModel) {} }`,
      }),
    ).resolves.toBeDefined();
  });

  it("a constructor parameter that cannot be resolved", async () => {
    await expect(
      buildProject({
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { constructor(readonly text: string) {} }`,
      }),
    ).rejects.toThrow(/HelloAppViewModel[\s\S]*string/);
  });

  it("two providers for the same type in one container", async () => {
    await expect(
      buildProject({
        "src/types.ts": `export interface Greeting { text: string }`,
        "src/more.ts": `import type { Greeting } from "./types"; export const greetingTwo = (): Greeting => ({ text: "b" });`,
        "src/HelloApp.container.ts": `
import type { Greeting } from "./types";
export * from "./more";
export const greeting = (): Greeting => ({ text: "a" });`,
      }),
    ).rejects.toThrow(/Greeting[\s\S]*greeting[\s\S]*greetingTwo|two providers/i);
  });

  it("a provider asking for the props of an element that does not link it", async () => {
    await expect(
      buildProject({
        "src/types.ts": `export interface Greeting { text: string } export interface OtherProps { name: string }`,
        "src/HelloApp.container.ts": `
import type { Props } from "@earkeep/framework";
import type { Greeting, OtherProps } from "./types";
export const greeting = (props: Props<OtherProps>): Greeting => ({ text: props.name });`,
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import type { Greeting } from "./types";
export class HelloAppViewModel implements ViewModel { constructor(private g: Greeting) {} get text() { return this.g.text; } }`,
      }),
    ).rejects.toThrow(/Props[\s\S]*OtherProps/);
  });
});

describe("component rules are build errors", () => {
  it("a one-word view element name", async () => {
    await expect(
      buildProject({
        "src/Editor.ts": view("Editor", "EditorViewModel"),
        "src/EditorViewModel.ts": `
import type { EditorViewModel as ViewModel } from "./Editor";
export class EditorViewModel implements ViewModel { text = "x"; }`,
      }),
    ).rejects.toThrow(/Editor[\s\S]*one word/i);
  });

  it("two elements with the same tag", async () => {
    await expect(
      buildProject({
        "src/a/TodoList.ts": view("TodoList", "ListA"),
        "src/a/ListAImpl.ts": `import type { ListA } from "./TodoList"; export class ListAImpl implements ListA { text = "a"; }`,
        "src/b/TodoList.ts": view("TodoList", "ListB"),
        "src/b/ListBImpl.ts": `import type { ListB } from "./TodoList"; export class ListBImpl implements ListB { text = "b"; }`,
      }),
    ).rejects.toThrow(/x-todo-list[\s\S]*static tag/);
  });

  it("a UI element that imports a model", async () => {
    await expect(
      buildProject({
        "src/CounterModel.ts": `export class CounterModel { count = 0; }`,
        "src/ui/CountBadge.ts": `
import { UIElement, html } from "@earkeep/framework";
import { CounterModel } from "../CounterModel";
const model = new CounterModel();
export class CountBadge extends UIElement<{ label: string }> {
  render({ label }: { label: string }) { return html\`\${label} \${model.count}\`; }
}`,
      }),
    ).rejects.toThrow(/CountBadge[\s\S]*CounterModel/);
  });

  it("a UI element that imports the reactivity API", async () => {
    await expect(
      buildProject({
        "src/ui/Clock.ts": `
import { UIElement, html, watch } from "@earkeep/framework";
export class Clock extends UIElement<{ label: string }> {
  render({ label }: { label: string }) { void watch; return html\`\${label}\`; }
}`,
      }),
    ).rejects.toThrow(/Clock[\s\S]*watch/);
  });

  it("a root element in index.html without a container", async () => {
    await expect(
      buildProject({
        "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel"),
        "src/HelloApp.container.ts": "",
      }),
    ).rejects.toThrow(/x-hello-app[\s\S]*static container/);
  });
});

describe("templates are compiled at build time", () => {
  it("ships planned markup instead of the template source", async () => {
    const { code } = await buildProject({});
    // The text fills the <p>, so it needs no markers.
    expect(code).toContain('compiled("<p></p>"');
    expect(code).not.toMatch(/html`<p>/);
  });

  it("compiles nested templates and attribute bindings", async () => {
    const { code } = await buildProject({
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) {
    return html\`<ul class="list \${vm.text}">\${[1, 2].map((n) => html\`<li data-n=\${n}>\${n}</li>\`)}</ul>\`;
  }
}`,
    });
    expect(code).toContain('compiled("<ul></ul>"');
    expect(code).toContain('compiled("<li></li>"');
    // Bindings are in the parts, not in the markup.
    expect(code).not.toContain("$ek$");
    expect(code).not.toContain("__ek__");
  });

  it("compiles a part whose expression is itself a template reading state", async () => {
    // The part's thunk and the inner template's own rewrite begin at one
    // position: the inner template must still compile whole.
    const { code } = await buildProject({
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) {
    return html\`\${html\`<b>\${vm.text}</b>\`}<i>after</i>\`;
  }
}`,
    });
    expect(code).toContain('compiled("<b></b>"');
    expect(code).toContain("<i>after</i>");
  });

  it("a binding in element position is a build error with its location", async () => {
    await expect(
      buildProject({
        "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p \${vm.text}></p>\`; }
}`,
      }),
    ).rejects.toThrow(/element position[\s\S]*HelloApp\.ts:7/);
  });
});
