/** Events bound in JSX on an element that declares events: the build checks the name and the handler as it does in `html` (BLD-6). */
import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import { cleanup, viteConfig, writeProject } from "./helpers.ts";

afterAll(cleanup);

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

/** A `Picker` that declares `pick` and `back`, a `Row` that declares `act`, and a `Main` whose JSX is `body`. */
function project(body: string) {
  return writeProject({
    "index.html": `<!doctype html><html><body><x-main-panel></x-main-panel></body></html>`,
    "tsconfig.json": tsconfig,
    "src/picker.tsx": `
import { UIElement } from "@earkeep/framework";
export class Picker extends UIElement<{}, { pick: string; back: void }> {
  render() { return <b on:click={this.emits("back")}></b>; }
}
export class Row extends UIElement<{}, { act: string }> {
  render() { return <b on:click={this.emits("act", "x")}></b>; }
}
export class Plain extends UIElement {
  render() { return <i></i>; }
}`,
    "src/main.tsx": `
import { container, ViewElement } from "@earkeep/framework";
import { Picker, Plain, Row } from "./picker.tsx";
void [Picker, Plain, Row];
export interface MainPanelViewModel {}
const vm = { back() {} };
@container<[], [MainPanelViewModel]>()
export class MainPanel extends ViewElement<MainPanelViewModel> {
  render() { return ${body}; }
}`,
  });
}

async function built(root: string) {
  await build({
    ...viteConfig(root, { external: ["MainPanelViewModel"], include: "src/**/*.{ts,tsx}" }),
    mode: "production",
    build: { write: false, minify: false },
  });
}

describe("events bound in JSX on an element that declares events (BLD-6)", () => {
  it("accepts a declared name, a name some element declares, an event of the DOM, and modifiers", async () => {
    const root = project(
      `<Picker on:pick$stop={(e: CustomEvent<string>) => e.detail} on:back={vm.back} on:click={(e: MouseEvent) => e.button} on:act={(e: CustomEvent<string>) => e.detail} document:keydown={() => 1}><Row /></Picker>`,
    );
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("refuses a misspelt name, with or without modifiers, naming the ones the element declares", async () => {
    for (const attr of ["on:pik={() => 1}", "on:pik$stop={() => 1}"]) {
      await expect(built(project(`<Picker ${attr} />`))).rejects.toThrow(
        /<x-picker> emits no "pik": the events it declares are pick, back\.[\s\S]*src\/main\.tsx:\d+:\d+/,
      );
    }
    await expect(built(project(`<Picker on:nobody={() => 1} />`))).rejects.toThrow(
      /emits no "nobody".*No element of the project declares it either/,
    );
  });

  it("refuses a handler that cannot take the declared CustomEvent", async () => {
    await expect(built(project(`<Picker on:pick={(e: CustomEvent<number>) => e.detail} />`))).rejects.toThrow(
      /The handler of @pick on <x-picker> does not take the CustomEvent declared for it/,
    );
  });

  it("leaves an element that declares no events as it was", async () => {
    await expect(built(project(`<Plain on:anything={() => 1} />`))).resolves.toBeUndefined();
  });
});
