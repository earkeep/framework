/** JSX in `.tsx` files: lowered to the plan an `html` template has, with the build errors and the analyses that go with it. */
import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import { Project } from "../../src/vite/analyze.ts";
import earkeep from "../../src/vite/index.ts";
import { viteConfig } from "./helpers.ts";
import { options, project, code } from "./jsx_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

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

  it("counts a component tag as an element the view draws (TPL-26)", () => {
    const root = project(`<Chip label="x" />`);
    const main = new Project(root, options).analysis().components.find((c) => c.cls.name === "MainPanel")!;
    expect(main.templateTags).toContain("x-chip");
  });

  it("fails the build when the whole ViewModel is handed to an element", () => {
    const root = project(`<Chip label="x" prop:vm={vm} />`, {}, "readonly n: number");
    expect(new Project(root, options).analysis().errors.join("\n")).toMatch(/gets away from MainPanel/);
  });

  it("lowers namespaced attributes with literal values and keeps static ones as markup", async () => {
    const root = project(`<input data-k="v" prop:foo="s" bool:inert="x" document:keydown={() => {}} aria-label="l" tabindex="1" />`);
    const out = await code(root);
    expect(out).toContain("data-k");
    expect(out).toContain(".foo");
    expect(out).toContain("?inert");
    expect(out).toContain("@document:keydown");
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
