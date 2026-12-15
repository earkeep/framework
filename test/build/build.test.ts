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

/** A view element; `decorated` gives it its view model class (`<vm>.ts`) to provide: the root of an app. */
const view = (name: string, vm: string, decorated = false) => `
import { ${decorated ? "container, " : ""}ViewElement, html } from "@earkeep/framework";
${decorated ? `import type { ${vm} as Impl } from "./${vm}";` : ""}
export interface ${vm} { readonly text: string }
${decorated ? "@container<[typeof Impl], []>()" : ""}
export class ${name} extends ViewElement<${vm}> {
  render(vm: ${vm}) { return html\`<p>\${vm.text}</p>\`; }
}`;

/** A minimal app: <x-hello-app> providing its ViewModel. Cases add or replace files. */
const base: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel", true),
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
  it("adds the script that defines every element to index.html, though nothing imports them (BLD-1)", async () => {
    const { html, code } = await buildProject({
      "src/HelloApp.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p><x-orphan></x-orphan>\`; }
}`,
      "src/ui/Orphan.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Orphan extends UIElement<{}> { render() { return html\`<i>orphan</i>\`; } }`,
    });
    expect(html).toMatch(/<script type="module"[^>]*src="[^"]+\.js"/);
    expect(code).toContain("x-hello-app");
    expect(code).toContain("<i>orphan</i>");
  });

  it("keeps tag names in a minified build (EL-7)", async () => {
    const { code } = await buildProject({}, { minify: true });
    expect(code).toMatch(/["'`]x-hello-app["'`]/);
  });

  it("does not take classes in stories, tests and testing/ folders for services", async () => {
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
});

describe("a client build leaves out what it does not use", () => {
  it("the template scanner, when every template is compiled (SSR-14)", async () => {
    const { code } = await buildProject({}, { minify: true });
    expect(code).not.toContain("are not supported");
  });

  it("the template planner, when every template is compiled", async () => {
    const { code } = await buildProject({}, { minify: true });
    // The elements whose indentation the planner drops.
    expect(code).not.toContain("datalist");
  });

  it("hot updates (SSR-14)", async () => {
    const { code } = await buildProject({}, { minify: true });
    // The keys hot updates swap classes under.
    expect(code).not.toMatch(/`(element|class):\$\{/);
  });

  it("but keeps server rendering by default", async () => {
    const { code } = await buildProject({}, { minify: true });
    expect(code).toContain("earkeep-state");
    expect(code).toContain("expected nothing");
  });

  it("and leaves it out with serverRender: false (SSR-13)", async () => {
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
  it("a view whose view model nothing provides", async () => {
    await expect(buildProject({ "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel") })).rejects.toThrow(
      /HelloApp[\s\S]*no @container declaration[\s\S]*HelloAppViewModel/,
    );
  });

  // The root lists its view model, which comes from an ancestor as the page runs.
  const handedOver = {
    "src/HelloApp.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
export interface HelloAppViewModel { readonly text: string }
@container<[], [HelloAppViewModel]>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
  };

  it("but not one named external, which an ancestor provides as the page runs", async () => {
    await expect(buildProject(handedOver, { external: ["HelloAppViewModel"] })).resolves.toBeDefined();
    await expect(buildProject(handedOver)).rejects.toThrow(/HelloAppViewModel[\s\S]*is provided nowhere on the path/);
  });

  it("nor one under an external prefix", async () => {
    await expect(buildProject(handedOver, { external: ["Hello*"] })).resolves.toBeDefined();
  });

  it("a constructor parameter that cannot be resolved (DI-2)", async () => {
    await expect(
      buildProject({
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { constructor(readonly text: string) {} }`,
      }),
    ).rejects.toThrow(/HelloAppViewModel[\s\S]*string/);
  });

  it("two services provided for one need (DI-6)", async () => {
    await expect(
      buildProject({
        "src/types.ts": `export interface Greeting { text: string }`,
        "src/more.ts": `import type { Greeting } from "./types"; export const greetingTwo = (): Greeting => ({ text: "b" });`,
        "src/HelloApp.services.ts": `
import type { Greeting } from "./types";
export * from "./more";
export { HelloAppViewModel } from "./HelloAppViewModel";
export const greeting = (): Greeting => ({ text: "a" });`,
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import type { Greeting } from "./types";
export class HelloAppViewModel implements ViewModel { constructor(private g: Greeting) {} get text() { return this.g.text; } }`,
        "src/HelloApp.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof import("./HelloApp.services.ts")], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
      }),
    ).rejects.toThrow(/Greeting is provided twice[\s\S]*greeting[\s\S]*greetingTwo/);
  });
});

describe("component rules are build errors", () => {
  it("a one-word view element name (BLD-4)", async () => {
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
        "src/a/todo_list.ts": view("TodoList", "ListA"),
        "src/a/ListAImpl.ts": `import type { ListA } from "./todo_list"; export class ListAImpl implements ListA { text = "a"; }`,
        "src/b/todo_list.ts": view("TodoList", "ListB"),
        "src/b/ListBImpl.ts": `import type { ListB } from "./todo_list"; export class ListBImpl implements ListB { text = "b"; }`,
      }),
    ).rejects.toThrow(/x-todo-list[\s\S]*static tag/);
  });

  it("a UI element that imports a model (BLD-2)", async () => {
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

  it("a UI element that imports a ViewModel (BLD-2)", async () => {
    await expect(
      buildProject({
        "src/ui/Echo.ts": `
import { UIElement, html } from "@earkeep/framework";
import { HelloAppViewModel } from "../HelloAppViewModel";
export class Echo extends UIElement<{ label: string }> {
  render({ label }: { label: string }) { return html\`\${label} \${new HelloAppViewModel().text}\`; }
}`,
      }),
    ).rejects.toThrow(/Echo[\s\S]*HelloAppViewModel/);
  });

  it("a UI element that imports selector (BLD-2)", async () => {
    await expect(
      buildProject({
        "src/ui/Pick.ts": `
import { UIElement, html, selector } from "@earkeep/framework";
export class Pick extends UIElement<{ label: string }> {
  render({ label }: { label: string }) { void selector; return html\`\${label}\`; }
}`,
      }),
    ).rejects.toThrow(/Pick[\s\S]*selector/);
  });

  it("a UI element that imports the reactivity API (BLD-2)", async () => {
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

  it("a root element in index.html without a declaration", async () => {
    await expect(buildProject({ "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel") })).rejects.toThrow(
      /x-hello-app[\s\S]*@container/,
    );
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
import { container, ViewElement, html } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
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

  it("compiles a spread into a part that lists the names after it, and keeps the value a thunk", async () => {
    const { code } = await buildProject({
      "src/HelloApp.ts": `
import { container, ViewElement, html, spread } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) {
    return html\`<p class="a" \${spread({ id: vm.text })} title=\${vm.text} lang="en">x</p>\`;
  }
}`,
    });
    expect(code).toContain('"...title lang"');
    expect(code).not.toContain("$ek$");
  });

  it("rewrites an event bound to a method path to call it on its object, and leaves other handlers alone", async () => {
    const { code } = await buildProject({
      "src/HelloApp.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string; save(): void; readonly nested?: { save(): void }; readonly keyed: Record<string, () => void>; readonly items: (() => void)[]; get(): { save(): void } }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  go() {}
  #hidden() {}
  render(vm: HelloAppViewModel) {
    const plain = () => {};
    return html\`<b @click=\${vm.save}></b><b @click=\${this.go}></b><b @click=\${this.#hidden}></b><b @click=\${vm.nested?.save}></b>
      <b @click=\${vm.keyed[vm.text]}></b><b @click=\${(vm.save)}></b><b @click=\${plain}></b><b @click=\${() => vm.save}></b><b @click=\${vm.text ? plain : null}></b>
      <b @click=\${vm.keyed[vm.text]()}></b><b title=\${vm.save}></b>
      <b @click=\${vm.keyed["save"]}></b><b @click=\${vm.items[0]}></b><b @click=\${vm.nested!.save}></b><b @click=\${vm.get().save}></b><b @click=\${vm.keyed[vm.get().save]}></b>\`;
  }
}`,
    });
    const call = (path: string, receiver: string) =>
      new RegExp(`\\(\\.\\.\\.__a\\) => \\w+\\(${path.replace(/[.\[\]?#]/g, "\\$&")}, ${receiver.replace(/[.\[\]?#]/g, "\\$&")}, __a\\)`);
    expect(code).toMatch(call("vm?.save", "vm"));
    expect(code).toMatch(call("this?.go", "this"));
    expect(code).toMatch(call("this?.#hidden", "this"));
    expect(code).toMatch(call("vm?.nested?.save", "vm?.nested"));
    expect(code).toMatch(call("vm?.keyed?.[vm?.text]", "vm?.keyed"));
    // Every step is read as if with ?., so a missing object does nothing.
    // Not a path to a method: handed on as it is (a thunk only when it reads state).
    expect(code).not.toMatch(/\(\.\.\.__a\) => \w+\(plain/);
    expect(code).toMatch(call('vm?.keyed?.["save"]', "vm?.keyed"));
    expect(code).toMatch(call("vm?.items?.[0]", "vm?.items"));
    expect(code).toMatch(call("vm?.nested?.save", "vm?.nested"));
    // A call on the way is not read twice.
    expect(code).not.toMatch(/\(\.\.\.__a\) => \w+\(vm\.get\(\)/);
    expect(code.match(/\(\.\.\.__a\) =>/g)).toHaveLength(9);
  });

  it("compiles a part whose expression is itself a template reading state", async () => {
    // The part's thunk and the inner template's own rewrite begin at one
    // position: the inner template must still compile whole.
    const { code } = await buildProject({
      "src/HelloApp.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) {
    return html\`\${html\`<b>\${vm.text}</b>\`}<i>after</i>\`;
  }
}`,
    });
    expect(code).toContain('compiled("<b></b>"');
    expect(code).toContain("<i>after</i>");
  });

  it("a binding in element position is a build error with its location (BLD-5)", async () => {
    await expect(
      buildProject({
        "src/HelloApp.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p\${vm.text}></p>\`; }
}`,
      }),
    ).rejects.toThrow(/element position[\s\S]*HelloApp\.ts:7/);
  });
});
