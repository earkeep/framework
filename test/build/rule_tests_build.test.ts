/**
 * One black-box test each for rules the other build tests do not exercise: a real project, built or served by the
 * plugin, and what a browser or the build's error says. The rule is in each title.
 */
import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import { chrome, cleanup, closeChrome, editFile, startDev, viteConfig, writeProject, type Files } from "./helpers.ts";

afterAll(async () => {
  await closeChrome();
  cleanup();
});

/** A page that loads the app's entry module. */
const page = (tag: string) =>
  `<!doctype html><html><body><${tag}></${tag}><script type="module" src="/src/main.ts"></script></body></html>`;

/** Serve `root` and run `check` against its page in Chrome, with the page's errors collected and asserted empty. */
async function inBrowser(
  root: string,
  options: Parameters<typeof startDev>[1],
  check: (p: import("playwright-core").Page) => Promise<void>,
  extra: Parameters<typeof startDev>[2] = {},
) {
  const server = await startDev(root, options, extra);
  const p = await (await chrome()).newPage();
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const connected = new Promise<void>((done, fail) => {
    timer = setTimeout(() => fail(new Error("the page did not connect to the dev server")), 20_000);
    p.on("console", (m) => m.text().includes("[vite] connected") && (clearTimeout(timer), done()));
  });
  // Rejected only when awaited: a failed goto must not leave an unhandled rejection behind.
  connected.catch(() => {});
  try {
    await p.goto(server.url);
    await connected;
    await check(p);
    expect(errors).toEqual([]);
  } finally {
    clearTimeout(timer);
    await p.close();
    await server.close();
  }
}

describe("rules of the build", () => {
  it("DI-1: builds a class by its constructor and calls a function, each with its parameters resolved by type", async () => {
    const root = writeProject({
      "index.html": page("x-clock-app"),
      "src/main.ts": `export {};`,
      "src/types.ts": `
export interface Clock { ticks: number }
export interface Label { readonly text: string }
export interface ClockAppViewModel { readonly text: string; tick(): void }`,
      "src/clock_app.services.ts": `
import type { Clock, Label } from "./types";
export { ClockAppViewModelImpl } from "./clock_app_view_model";
// A function: its return type is the token it provides, and the plain object it returns is made observable.
export const clock = (): Clock => ({ ticks: 0 });
// A function whose own parameter is resolved the same way as a constructor's.
export const label = (c: Clock): Label => ({ text: "from a function, ticks " + c.ticks });
export { Greeter } from "./greeter";`,
      "src/greeter.ts": `
import type { Clock, Label } from "./types";
// The Clock is kept only in a closure, never in a field of a scanned class: what makes it observable is the function that made it.
export class Greeter {
  readonly line: () => string;
  constructor(clock: Clock, label: Label) { this.line = () => label.text + " / " + clock.ticks; }
}`,
      "src/clock_app_view_model.ts": `
import type { Clock, ClockAppViewModel } from "./types";
import type { Greeter } from "./greeter";
export class ClockAppViewModelImpl implements ClockAppViewModel {
  readonly #line: () => string;
  readonly #bump: () => void;
  constructor(greeter: Greeter, clock: Clock) {
    this.#line = () => greeter.line();
    this.#bump = () => void (clock.ticks += 1);
  }
  get text() { return this.#line(); }
  tick() { this.#bump(); }
}`,
      "src/clock_app.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { ClockAppViewModel } from "./types";
@container<[typeof import("./clock_app.services.ts")], []>()
export class ClockApp extends ViewElement<ClockAppViewModel> {
  render(vm: ClockAppViewModel) { return html\`<button @click=\${vm.tick}>tick</button><p class="out">\${vm.text}</p>\`; }
}`,
    });
    await inBrowser(root, {}, async (p) => {
      await p.waitForSelector("p.out");
      // The view model's constructor got the Greeter (a class, itself built from the Clock and the Label) and the same
      // Clock object the function made; the Label function got that Clock too.
      expect(await p.textContent("p.out")).toBe("from a function, ticks 0 / 0");
      await p.click("button");
      await p.waitForFunction(() => document.querySelector("p.out")?.textContent === "from a function, ticks 0 / 1");
    });
  }, 60_000);

  it("DI-3: loads a services file with the view that provides it, which no view or ViewModel imports", async () => {
    const root = writeProject({
      "index.html": page("x-note-app"),
      "src/main.ts": `export {};`,
      "src/types.ts": `export interface NoteAppViewModel { readonly text: string }`,
      "src/note_app.services.ts": `
(globalThis as { __servicesLoaded?: boolean }).__servicesLoaded = true;
import type { NoteAppViewModel } from "./types";
export class NoteAppViewModelImpl implements NoteAppViewModel { text = "from the services file"; }`,
      "src/note_app.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { NoteAppViewModel } from "./types";
@container<[typeof import("./note_app.services.ts")], []>()
export class NoteApp extends ViewElement<NoteAppViewModel> {
  render(vm: NoteAppViewModel) { return html\`<p class="out">\${vm.text}</p>\`; }
}`,
    });
    await inBrowser(root, {}, async (p) => {
      await p.waitForSelector("p.out");
      expect(await p.textContent("p.out")).toBe("from the services file");
      expect(await p.evaluate(() => (globalThis as { __servicesLoaded?: boolean }).__servicesLoaded)).toBe(true);
    });
  }, 60_000);

  it("GAL-8: mounts only the open canvas, so another canvas's elements and side effects never run", async () => {
    const story = (title: string, name: string) => `
import type { Meta, UIStory } from "@earkeep/framework/gallery";
import { ${name} } from "./${name.toLowerCase()}";
export default { title: "${title}", component: ${name} } satisfies Meta<typeof ${name}>;
export const Default: UIStory<{}> = { props: {} };`;
    const probe = (name: string) => `
import { UIElement, html } from "@earkeep/framework";
export class ${name} extends UIElement {
  render() {
    ((globalThis as { __probes?: string[] }).__probes ??= []).push("${name}");
    return html\`<i class="probe">${name}</i>\`;
  }
}`;
    const root = writeProject({
      "index.html": `<!doctype html><html><body></body></html>`,
      "src/first.ts": probe("First"),
      "src/second.ts": probe("Second"),
      "src/first.stories.ts": story("Canvases/First", "First"),
      "src/second.stories.ts": story("Canvases/Second", "Second"),
    });
    const server = await startDev(root, {});
    const p = await (await chrome()).newPage();
    const probes = () => p.evaluate(() => (globalThis as { __probes?: string[] }).__probes ?? []);
    try {
      await p.goto(`${server.url}/__gallery?canvas=${encodeURIComponent("Canvases/First")}`);
      await p.waitForSelector(".ek-frame i.probe");
      expect(await p.locator(".ek-frame").count()).toBe(1);
      expect(await probes()).toEqual(expect.arrayContaining(["First"]));
      expect(await probes()).not.toContain("Second");
      await p.keyboard.press("]");
      await p.waitForFunction(() => document.querySelector(".ek-frame i.probe")?.textContent === "Second");
      expect(await probes()).toContain("Second");
    } finally {
      await p.close();
      await server.close();
    }
  }, 60_000);

  it("DI-4: refuses a view with no @container declaration, naming what to add", async () => {
    const files: Files = {
      "index.html": `<!doctype html><html><body><x-app-view></x-app-view></body></html>`,
      "src/types.ts": `
export interface AppViewModel { readonly text: string }
export interface RowViewModel { readonly text: string }`,
      "src/models.ts": `
import type { AppViewModel, RowViewModel } from "./types";
export class AppViewModelImpl implements AppViewModel { text = "app"; }
export class RowViewModelImpl implements RowViewModel { text = "row"; }`,
      "src/app_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel } from "./types";
import type { AppViewModelImpl, RowViewModelImpl } from "./models";
import "./item_row_view";
@container<[AppViewModelImpl, RowViewModelImpl], []>()
export class AppView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<p>\${vm.text}</p><x-item-row></x-item-row>\`; }
}`,
      "src/item_row_view.ts": `
import { ViewElement, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
    };
    const message = (f: Files) =>
      build({ ...viteConfig(writeProject(f)), mode: "production", build: { write: false, minify: false } }).then(
        () => "",
        (e: Error) => e.message,
      );
    expect(await message(files)).toContain(
      "ItemRowView (src/item_row_view.ts): no @container declaration, and nothing else builds RowViewModel. Add @container<[Provides], [Needs]>() to the view.",
    );
    // With the declaration the same project builds.
    const declared = files["src/item_row_view.ts"]
      .replace(`import { ViewElement, html }`, `import { ViewElement, container, html }`)
      .replace(`export class ItemRowView`, `@container<[], [RowViewModel]>()\nexport class ItemRowView`);
    expect(await message({ ...files, "src/item_row_view.ts": declared })).toBe("");
  }, 60_000);

  it("TPL-19: draws a template from a package outside the scanned sources, and again when what it read changes", async () => {
    const root = writeProject({
      "index.html": page("x-kit-app"),
      "src/main.ts": `export {};`,
      "node_modules/ui-kit/package.json": JSON.stringify({ name: "ui-kit", version: "1.0.0", type: "module", exports: "./index.js" }),
      // Plain JavaScript in a package: the plugin neither scans nor compiles it.
      "node_modules/ui-kit/index.js": `
import { html } from "@earkeep/framework";
// The whole output of a component's render: the values are read by render() itself and handed over as they are.
export const panel = (label, tone, next) => html\`<button @click=\${next}>next</button><b class="badge \${tone}" title=\${label}>\${label}</b>\`;`,
      "src/types.ts": `export interface KitAppViewModel { readonly label: string; readonly tone: string; next(): void }`,
      "src/kit_app_view_model.ts": `
import type { KitAppViewModel } from "./types";
export class KitAppViewModelImpl implements KitAppViewModel {
  label = "first";
  tone = "calm";
  next() { this.label = "second"; this.tone = "loud"; }
}`,
      "src/kit_app.ts": `
import { ViewElement, container } from "@earkeep/framework";
import { panel } from "ui-kit";
import type { KitAppViewModel } from "./types";
import type { KitAppViewModelImpl } from "./kit_app_view_model";
@container<[typeof KitAppViewModelImpl], []>()
export class KitApp extends ViewElement<KitAppViewModel> {
  render(vm: KitAppViewModel) { return panel(vm.label, vm.tone, () => vm.next()); }
}`,
    });
    await inBrowser(
      root,
      { gallery: false, graph: false },
      async (p) => {
        await p.waitForSelector("b.badge");
        expect(await p.evaluate(() => document.querySelector("b.badge")!.outerHTML)).toBe('<b class="badge calm" title="first">first</b>');
        await p.click("button");
        await p.waitForFunction(() => document.querySelector("b.badge")?.textContent === "second");
        expect(await p.evaluate(() => document.querySelector("b.badge")!.outerHTML)).toBe(
          '<b class="badge loud" title="second">second</b>',
        );
      },
      { optimizeDeps: { exclude: ["ui-kit"] } },
    );
  }, 60_000);

  it("GAL-7: opens the gallery on an index grouped by the first segment of the title, sorted by rank, then by name", async () => {
    const story = (title: string, rank?: number) => `
import type { Meta, UIStory } from "@earkeep/framework/gallery";
import { Plain } from "./plain";
export default { title: "${title}", component: Plain${rank === undefined ? "" : `, rank: ${rank}`} } satisfies Meta<typeof Plain>;
export const Default: UIStory<{}> = { props: {} };`;
    const root = writeProject({
      "index.html": `<!doctype html><html><body></body></html>`,
      "src/plain.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Plain extends UIElement { render() { return html\`<i>plain</i>\`; } }`,
      "src/screens_home.stories.ts": story("Screens/Home"),
      "src/components_beta.stories.ts": story("Components/Beta"),
      "src/components_alpha.stories.ts": story("Components/Alpha"),
      "src/components_zed.stories.ts": story("Components/Zed", -1),
      "src/components_late.stories.ts": story("Components/Aaa late", 5),
    });
    const server = await startDev(root, {});
    const p = await (await chrome()).newPage();
    try {
      await p.goto(`${server.url}/__gallery`);
      await p.waitForSelector('.ek-index a[href*="canvas"]');
      expect(await p.locator(".ek-index h2").allTextContents()).toEqual(["Components", "Screens"]);
      const under = (group: string) => p.locator(`.ek-index h2:has-text("${group}") + ul a[href*="canvas"]`).allTextContents();
      expect(await under("Components")).toEqual([
        expect.stringContaining("Zed"),
        expect.stringContaining("Alpha"),
        expect.stringContaining("Beta"),
        expect.stringContaining("Aaa late"),
      ]);
      expect(await under("Screens")).toEqual([expect.stringContaining("Home")]);
    } finally {
      await p.close();
      await server.close();
    }
  }, 60_000);

  it("HMR-2: keeps the DOM of a template that did not change when a sibling template is edited", async () => {
    const root = writeProject({
      "index.html": page("x-counter-app"),
      "src/main.ts": `export {};`,
      "src/types.ts": `export interface CounterAppViewModel { readonly count: number; increment(): void }`,
      "src/counter_app_view_model.ts": `
import type { CounterAppViewModel } from "./types";
export class CounterAppViewModelImpl implements CounterAppViewModel {
  count = 0;
  increment() { this.count += 1; }
}`,
      "src/counter_app.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { CounterAppViewModel } from "./types";
import type { CounterAppViewModelImpl } from "./counter_app_view_model";
@container<[typeof CounterAppViewModelImpl], []>()
export class CounterApp extends ViewElement<CounterAppViewModel> {
  render(vm: CounterAppViewModel) {
    return html\`<div>\${html\`<p class="label">Count: \${vm.count}</p>\`}\${html\`<input class="draft">\`}<button @click=\${vm.increment}>+</button></div>\`;
  }
}`,
    });
    await inBrowser(root, { gallery: false, graph: false }, async (p) => {
      await p.waitForSelector("input.draft");
      await p.click("button");
      await p.fill("input.draft", "half typed");
      await p.evaluate(() => {
        const w = window as unknown as { __mark: number; __input: Element | null };
        w.__mark = 1;
        w.__input = document.querySelector("input.draft");
      });
      editFile(root, "src/counter_app.ts", (c) => c.replace("Count: ", "Clicks: "));
      await p.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 1");
      expect(
        await p.evaluate(() => {
          const w = window as unknown as { __mark?: number; __input: Element | null };
          const input = document.querySelector("input.draft") as HTMLInputElement;
          return { reloaded: !w.__mark, sameInput: input === w.__input, typed: input.value };
        }),
      ).toEqual({ reloaded: false, sameInput: true, typed: "half typed" });
    });
  }, 60_000);
});
