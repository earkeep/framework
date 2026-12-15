/** JSX in `.tsx` files: lowered to the plan an `html` template has, with the build errors and the analyses that go with it. */
import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import { Project } from "../../src/vite/analyze.ts";
import { viteConfig } from "./helpers.ts";
import { options, project, code } from "./jsx_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("a .tsx file", () => {
  it("names the tag of a component class, however it is imported, and writes a property where it says prop: (TPL-26)", async () => {
    const root = project(`<><Chip label={String(vm.n)} prop:items={[]} /><ui.Chip label="q" /></>`, {}, "readonly n: number");
    const out = await code(root);
    expect(out).toContain("<x-chip");
    expect(out).toContain(".items");
    expect(out.match(/x-chip/g)!.length).toBeGreaterThanOrEqual(2);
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

  it("writes a namespaced tag as it is", async () => {
    const out = await code(project("<svg><svg:rect /></svg>"));
    expect(out).toContain("svg:rect");
  });

  it("writes a literal or bare attribute on a declared prop by the name the element observes", async () => {
    const out = await code(project(`<Chip label="x" someProp="lit" isOpen />`));
    expect(out).toContain('some-prop=\\"lit');
    expect(out).toContain("is-open");
  });
});
