/** JSX in `.tsx` files: lowered to the plan an `html` template has, with the build errors and the analyses that go with it. */
import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import { Project } from "../../src/vite/analyze.ts";
import earkeep from "../../src/vite/index.ts";
import { cleanup, viteConfig, writeProject, type Files } from "./helpers.ts";

afterAll(cleanup);

const index = `<!doctype html><html><body><x-main-panel></x-main-panel></body></html>`;
const tsconfig = JSON.stringify({
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "bundler",
    strict: true,
    allowImportingTsExtensions: true,
    jsx: "react-jsx",
    jsxImportSource: "@earkeep/framework",
    paths: { "@earkeep/framework": [`${new URL("../../src/index.ts", import.meta.url).pathname}`] },
  },
});
const options = {
  external: ["MainPanelViewModel"],
  include: "src/**/*.{ts,tsx}",
  stories: "src/**/*.stories.{ts,tsx}",
  tagPrefix: "x",
  mode: "production",
};

/** A view `Main` whose render returns `body`, with a `Chip` element beside it. */
function project(body: string, extra: Files = {}, vm = "") {
  return writeProject({
    "index.html": index,
    "tsconfig.json": tsconfig,
    "src/chip.tsx": `
import { UIElement } from "@earkeep/framework";
export class Chip extends UIElement<{ label: string; someProp?: string; isOpen?: boolean }> {
  render({ label }: { label: string }) { return <i>{label}</i>; }
}`,
    "src/main.tsx": `
import { container, ViewElement, repeat } from "@earkeep/framework";
import * as ui from "./chip.tsx";
import { Chip } from "./chip.tsx";
void [ui, Chip, repeat];
export interface MainPanelViewModel { ${vm} }
@container<[], [MainPanelViewModel]>()
export class MainPanel extends ViewElement<MainPanelViewModel> {
  render(vm: MainPanelViewModel) { return ${body}; }
}`,
    ...extra,
  });
}

async function code(root: string, files = {}) {
  const result = await build({
    ...viteConfig(root, { include: options.include, stories: options.stories, external: options.external }),
    build: { write: false, minify: false },
    ...files,
  });
  const outputs = (Array.isArray(result) ? result : [result as never]).flatMap((r: { output: unknown[] }) => r.output);
  return outputs.map((o) => (o as { code?: string }).code ?? "").join("\n");
}

describe("a .tsx file", () => {
  it("compiles JSX to a hoisted plan, the values as thunks, a method handler bound to its object", async () => {
    const root = project(
      `<button class="a" on:click={vm.n ? vm.toString : undefined} title={String(vm.n)}>{vm.n} <Chip label="x" /></button>`,
      {},
      "readonly n: number; toString(): string",
    );
    const out = await code(root);
    expect(out).toContain("<button");
    expect(out).toContain("x-chip");
    expect(out).not.toContain("jsx-runtime");
  });

  it("names the tag of a component class, however it is imported, and writes a property where it says prop: (TPL-26)", async () => {
    const root = project(`<><Chip label={String(vm.n)} prop:items={[]} /><ui.Chip label="q" /></>`, {}, "readonly n: number");
    const out = await code(root);
    expect(out).toContain("<x-chip");
    expect(out).toContain(".items");
    expect(out.match(/x-chip/g)!.length).toBeGreaterThanOrEqual(2);
  });

  it("counts a component tag as an element the view draws (TPL-26)", () => {
    const root = project(`<Chip label="x" />`);
    const main = new Project(root, options).analysis().components.find((c) => c.cls.name === "MainPanel")!;
    expect(main.templateTags).toContain("x-chip");
  });

  it("follows the ViewModel through JSX as it does through a template string (VW-13)", () => {
    const root = project(
      `<p class={{ on: vm.on }} on:click={vm.go}>{vm.n}</p>`,
      {},
      "readonly n: number; readonly on: boolean; go(): void; unused: string",
    );
    const analysis = new Project(root, options).analysis();
    const use = analysis.viewModelUse.find((u) => u.view.cls.name === "MainPanel")!;
    expect(use.read).toEqual(["go", "n", "on"]);
    expect(analysis.errors.join("\n")).toMatch(/MainPanelViewModel\.unused is never used/);
  });

  it("fails the build when the whole ViewModel is handed to an element", () => {
    const root = project(`<Chip label="x" prop:vm={vm} />`, {}, "readonly n: number");
    expect(new Project(root, options).analysis().errors.join("\n")).toMatch(/gets away from MainPanel/);
  });

  it("fails the build with the file and line for what it cannot lower (TPL-26, BLD-5)", async () => {
    const message = async (body: string) => {
      const root = project(body);
      return build({ ...viteConfig(root, { external: options.external }), build: { write: false } }).then(
        () => "",
        (e: Error) => e.message,
      );
    };
    expect(await message(`<hr>child</hr>`)).toMatch(/void element[\s\S]*src\/main\.tsx:\d+:\d+/);
    expect(await message(`<input foo:bar={1} />`)).toMatch(/none of on:/);
    expect(await message(`<input value={} />`)).toMatch(/has no expression/);
    expect(await message(`<Missing />`)).toMatch(/not an element of the project/);
    expect(await message(`<this />`)).toMatch(/not an element of the project/);
    expect(await message(`<p a={1}><textarea>{vm.n}</textarea></p>`)).toMatch(/Bindings inside <textarea>/);
  });

  it("lowers namespaced attributes with literal values and keeps static ones as markup", async () => {
    const root = project(`<input data-k="v" prop:foo="s" bool:inert="x" document:keydown={() => {}} aria-label="l" tabindex="1" />`);
    const out = await code(root);
    expect(out).toContain("data-k");
    expect(out).toContain(".foo");
    expect(out).toContain("?inert");
    expect(out).toContain("@document:keydown");
  });

  it("lowers the modifiers after a $ to the template's dotted ones, and fails the build for a bad one (BLD-7, TPL-27)", async () => {
    const root = project(
      `<form on:submit$prevent={vm.go} document:pointerdown$capture={vm.go} on:click$stop$self={vm.go}></form>`,
      {},
      "go(): void",
    );
    const out = await code(root);
    expect(out).toContain("@submit.prevent");
    expect(out).toContain("@document:pointerdown.capture");
    expect(out).toContain("@click.stop.self");
    const message = async (body: string) => {
      const bad = project(body);
      return build({ ...viteConfig(bad, { external: options.external }), build: { write: false } }).then(
        () => "",
        (e: Error) => e.message,
      );
    };
    expect(await message(`<p on:click$esc={() => {}} />`)).toMatch(/"\$esc" is no listener modifier[\s\S]*src\/main\.tsx:\d+:\d+/);
    expect(await message(`<p on:click$stop$stop={() => {}} />`)).toMatch(/written twice/);
    expect(await message(`<p on:click$ />`)).toMatch(/needs a value|empty one/);
  });

  it("finds a component by its class name when another plugin changed the file first", async () => {
    const build1 = async (body: string) => {
      const root = project(body);
      const before = {
        name: "earlier",
        enforce: "pre" as const,
        transform: (c: string, id: string) => (id.endsWith("main.tsx") ? c + "\n// earlier" : null),
      };
      const plugins = [before, earkeep({ external: options.external })];
      return build({ ...viteConfig(root, { external: options.external }, { plugins }), build: { write: false, minify: false } }).then(
        (r) => JSON.stringify(r),
        (e: Error) => e.message,
      );
    };
    expect(await build1('<Chip label="x" />')).toContain("x-chip");
    expect(await build1("<Missing />")).toMatch(/not an element of the project/);
  });

  it("writes a namespaced tag as it is", async () => {
    const out = await code(project("<svg><svg:rect /></svg>"));
    expect(out).toContain("svg:rect");
  });
  it("writes a literal or bare attribute on a declared prop by the name the element observes", async () => {
    const out = await code(project(`<Chip label="x" someProp="lit" isOpen />`));
    expect(out).toContain('some-prop=\\"lit');
    expect(out).toContain("is-open");
  });

  it("keeps the module of a class tag loaded when nothing else names its import", async () => {
    const out = await code(project(`<Chip label="x" />`));
    expect(out).toContain("class Chip");
  });

  it("says where a bare namespaced or event attribute, or an unknown namespace, is", async () => {
    const message = async (body: string) => {
      const root = project(body);
      return build({ ...viteConfig(root, { external: options.external }), build: { write: false } }).then(
        () => "",
        (e: Error) => e.message,
      );
    };
    expect(await message(`<input prop:x />`)).toMatch(/needs a value[\s\S]*src\/main\.tsx:\d+:\d+/);
    expect(await message(`<button on:click />`)).toMatch(/needs a value/);
    expect(await message(`<button onClick />`)).toMatch(/an event is written on:click=\{…\}/);
    expect(await message(`<button onClick={vm.go} />`)).toMatch(/an event is written on:click/);
    expect(await message(`<button window:onResize={vm.go} />`)).toMatch(/written window:resize/);
    expect(await message(`<input foo:bar={1} />`)).toMatch(/none of on:[\s\S]*src\/main\.tsx:\d+:\d+/);
    expect((await code(project(`<input>{/* a comment */}</input>`))).length).toBeGreaterThan(0);
  });
});
