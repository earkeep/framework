/** The projects and helpers the declared_events tests share. */
import { build } from "vite";
import { viteConfig, writeProject } from "./helpers.ts";

export const tsconfig = JSON.stringify({
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "bundler",
    strict: true,
    allowImportingTsExtensions: true,
    paths: { "@earkeep/framework": [`${new URL("../../src/index.ts", import.meta.url).pathname}`] },
  },
});

/** A `Picker` that declares `pick` (a string), `back` and a native-looking `count`, drawn by a `Main` whose template is `body`. */
export function project(body: string, preamble = "") {
  return writeProject({
    "index.html": `<!doctype html><html><body><x-main-panel></x-main-panel></body></html>`,
    "tsconfig.json": tsconfig,
    "src/picker.ts": `
import { UIElement, html } from "@earkeep/framework";
type PickerEvents = { pick: string; back: void };
export class Picker extends UIElement<{}, PickerEvents> {
  render() { return html\`<b @click=\${this.emits("back")}></b>\`; }
}
/** A row that sends \`act\` up through whatever it is drawn in, and a picker that overrides addEventListener. */
export class Row extends UIElement<{}, { act: string }> {
  render() { return html\`<b @click=\${this.emits("act", "x")}></b>\`; }
}
export class Count extends UIElement<{}, { act: number }> {
  render() { return html\`<b></b>\`; }
}
export class Loud extends UIElement<{}, { loud: void }> {
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void {
    super.addEventListener(type, listener, options);
  }
  render() { return html\`<b></b>\`; }
}
export class Plain extends UIElement {
  render() { return html\`<i></i>\`; }
}`,
    "src/main.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
import { Picker, Plain, Row, Loud, Count } from "./picker.ts";
void [Picker, Plain, Row, Loud, Count];
export interface MainPanelViewModel {}
const vm = { pick(id: string) { void id; }, pickEvent(e: CustomEvent<string>) { void e; }, back() {} };
${preamble}
@container<[], [MainPanelViewModel]>()
export class MainPanel extends ViewElement<MainPanelViewModel> {
  render() { return ${body}; }
}`,
  });
}

export async function built(root: string) {
  await build({
    ...viteConfig(root, { external: ["MainPanelViewModel"], checks: { eventFreeHandlers: "off" } }),
    mode: "production",
    build: { write: false, minify: false },
  });
}
