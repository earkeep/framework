/** Events an element declares, bound in an `html` template: the build checks the name and the handler's event. */
import { describe, it, expect, afterAll } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import earkeep from "../../src/vite/index.ts";
import { cleanup, viteConfig, writeProject } from "./helpers.ts";

afterAll(cleanup);

const tsconfig = JSON.stringify({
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
function project(body: string, preamble = "") {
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

async function built(root: string) {
  await build({
    ...viteConfig(root, { external: ["MainPanelViewModel"], checks: { eventFreeHandlers: "off" } }),
    mode: "production",
    build: { write: false, minify: false },
  });
}

describe("events bound on an element that declares events", () => {
  it("accepts a declared event with a handler that takes its CustomEvent, or any wider event (EL-14)", async () => {
    const root = project(
      `html\`
      <x-picker @pick=\${(e: CustomEvent<string>) => e.detail} @back=\${vm.back}></x-picker>
      <x-picker @pick=\${vm.pickEvent}></x-picker>
      <x-picker @pick=\${(e: Event) => e.type}></x-picker>
      <x-picker @back=\${() => 1}></x-picker>
      <x-picker @pick=\${{ handleEvent(e: CustomEvent<string>) { e.detail; } }}></x-picker>
      <x-picker @pick=\${null}></x-picker>
      <x-picker @pick=\${(...all: unknown[]) => all}></x-picker>
      <x-picker @pick=\${logAny}></x-picker>
      <x-picker @pick=\${union}></x-picker>
      <x-picker @pick=\${(e: CustomEvent<string> & { currentTarget: HTMLElement }) => e.detail}></x-picker>\``,
      "function logAny<T>(x: T) { void x; }\ndeclare const union: ((e: CustomEvent<string>) => void) | ((e: Event, x: number) => void);",
    );
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("still takes the events of the DOM, and a listener on the document or window", async () => {
    const root = project(
      `html\`<x-picker @click=\${(e: MouseEvent) => e.button} @document:keydown=\${(e: KeyboardEvent) => e.key}></x-picker>\``,
    );
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("refuses an event the element does not declare, naming the ones it does (EL-11)", async () => {
    const root = project(`html\`<x-picker @pik=\${() => 1}></x-picker>\``);
    await expect(built(root)).rejects.toThrow(/<x-picker> emits no "pik": the events it declares are pick, back\./);
  });

  it("refuses a handler that cannot take the event's CustomEvent (EL-14)", async () => {
    for (const handler of [
      "(e: CustomEvent<number>) => e.detail",
      "(e: MouseEvent) => e.button",
      "vm.pick",
      "{ handleEvent(e: KeyboardEvent) {} }",
    ]) {
      const root = project(`html\`<x-picker @pick=\${${handler}}></x-picker>\``);
      await expect(built(root)).rejects.toThrow(/The handler of @pick on <x-picker> does not take the CustomEvent declared for it/);
    }
  });

  it("checks an event with modifiers against the declaration as it checks the bare one (BLD-6)", async () => {
    const ok = project(
      `html\`<x-picker @pick.stop=\${(e: CustomEvent<string>) => e.detail} @back.prevent.self=\${vm.back} @click.stop=\${(e: MouseEvent) => e.button}></x-picker>\``,
    );
    await expect(built(ok)).resolves.toBeUndefined();
    const wrongName = project(`html\`<x-picker @pik.stop=\${() => 1}></x-picker>\``);
    await expect(built(wrongName)).rejects.toThrow(/<x-picker> emits no "pik"/);
    const wrongHandler = project(`html\`<x-picker @pick.stop.prevent=\${(e: CustomEvent<number>) => e.detail}></x-picker>\``);
    await expect(built(wrongHandler)).rejects.toThrow(/The handler of @pick on <x-picker> does not take the CustomEvent declared for it/);
  });

  it("refuses an unknown, repeated or empty modifier, passive with prevent, and a modifier on a binding that is no listener (BLD-7)", async () => {
    const cases: [string, RegExp][] = [
      ["@click.enter=${vm.back}", /"\.enter" is no listener modifier[\s\S]*src\/main\.ts:\d+:\d+/],
      ["@click.stop.stop=${vm.back}", /"\.stop" is written twice/],
      ["@click.=${vm.back}", /an empty one is no listener modifier/],
      ["@click.Stop=${vm.back}", /is no listener modifier/],
      ["@wheel.passive.prevent=${vm.back}", /"\.passive" and "\.prevent" do not go together/],
      ["@document:keydown.esc=${vm.back}", /"\.esc" is no listener modifier/],
      ["class.prevent=${vm.back}", /belong on a listener/],
    ];
    for (const [attr, message] of cases) {
      const root = project(`html\`<x-plain ${attr}></x-plain>\``);
      await expect(built(root)).rejects.toThrow(message);
    }
  });

  it("leaves an element that declares no events as it was", async () => {
    const root = project(`html\`<x-plain @anything=\${(e: MouseEvent) => e.button} @pick=\${vm.pick}></x-plain>\``);
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("takes an event a descendant sends up when some element declares it, checking the handler against it (EL-14)", async () => {
    const ok = project(`html\`<x-picker @act=\${(e: CustomEvent<string>) => e.detail}><x-row></x-row></x-picker>\``);
    await expect(built(ok)).resolves.toBeUndefined();
    // Another element declaring the name with another detail does not make this handler wrong.
    const other = project(`html\`<x-picker @act=\${(e: CustomEvent<number>) => e.detail}><x-count></x-count></x-picker>\``);
    await expect(built(other)).resolves.toBeUndefined();
    const wrong = project(`html\`<x-picker @act=\${(e: CustomEvent<boolean>) => e.detail}><x-row></x-row></x-picker>\``);
    await expect(built(wrong)).rejects.toThrow(/The handler of @act on <x-picker> does not take the CustomEvent declared for it/);
    const nobody = project(`html\`<x-picker @nobody=\${() => 1}></x-picker>\``);
    await expect(built(nobody)).rejects.toThrow(/emits no "nobody".*No element of the project declares it either/);
  });

  it("knows the events of the DOM when the element overrides addEventListener", async () => {
    const root = project(`html\`<x-loud @click=\${(e: MouseEvent) => e.button} @loud=\${() => 1}></x-loud>\``);
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("takes a handler that writes the detail of an event with none as null, undefined or void", async () => {
    const root = project(
      `html\`<x-picker @back=\${(e: CustomEvent<null>) => e.detail}></x-picker>
      <x-picker @back=\${(e: CustomEvent<void>) => e.detail}></x-picker>
      <x-picker @back=\${(e: CustomEvent<undefined>) => e.detail}></x-picker>\``,
    );
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("does not crash when the project's lib has no DOM: the events of the DOM are then unknown", async () => {
    const root = project(`html\`<x-picker @click=\${() => 1}></x-picker>\``);
    writeFileSync(join(root, "tsconfig.json"), tsconfig.replace('"strict":true', '"strict":true,"lib":["ES2022"]'));
    await expect(built(root)).rejects.toThrow(/emits no "click"/);
  });

  it("leaves a handler unchecked when another plugin changed the file first", async () => {
    const root = project(`html\`<x-picker @pick=\${(e: MouseEvent) => e.button}></x-picker>\``);
    const earlier = {
      name: "earlier",
      enforce: "pre" as const,
      transform: (c: string, id: string) => (id.endsWith("main.ts") ? c + "\n// earlier" : null),
    };
    const config = viteConfig(
      root,
      { external: ["MainPanelViewModel"] },
      { plugins: [earlier, earkeep({ external: ["MainPanelViewModel"] })] },
    );
    await expect(build({ ...config, mode: "production", build: { write: false, minify: false } })).resolves.toBeDefined();
  });
});
