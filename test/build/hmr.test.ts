import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { chrome, cleanup, closeChrome, editFile, startDev, writeProject } from "./helpers.ts";

const files = {
  "index.html": `<!doctype html><html><body><x-counter-app></x-counter-app></body></html>`,
  "src/CounterApp.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { CounterAppViewModel as Impl } from "./CounterAppViewModel";
export interface CounterAppViewModel { readonly count: number; increment(): void }
@container<[typeof Impl], []>()
export class CounterApp extends ViewElement<CounterAppViewModel> {
  render(vm: CounterAppViewModel) {
    return html\`<p class="label">Count: \${vm.count}</p>
      <input class="draft">
      <button @click=\${() => vm.increment()}>+</button>
      <x-badge text="hello"></x-badge>\`;
  }
}`,
  "src/CounterAppViewModel.ts": `
import type { CounterAppViewModel as ViewModel } from "./CounterApp";
export class CounterAppViewModel implements ViewModel {
  count = 0;
  increment() { this.count += 1; }
}`,
  "src/ui/Badge.ts": `
import { UIElement, html, css } from "@earkeep/framework";
export class Badge extends UIElement<{ text: string }> {
  static shadow = true;
  static styles = [css\`span { color: rgb(255, 0, 0); }\`];
  render({ text }: { text: string }) { return html\`<span>\${text}</span>\`; }
}`,
};

let root: string;
let server: Awaited<ReturnType<typeof startDev>>;
let page: Page;
let connections = 0;
const hotUpdates: string[] = [];

/** Wait until Vite reports the hot update of `file`. */
async function hotUpdated(file: string) {
  const until = Date.now() + 15_000;
  while (!hotUpdates.some((m) => m.includes(file))) {
    if (Date.now() > until) throw new Error(`no hot update of ${file}`);
    await new Promise((r) => setTimeout(r, 20));
  }
  hotUpdates.length = 0;
}

/** Wait until the page's HMR client has connected `n` times in total. */
async function connected(n: number) {
  const until = Date.now() + 10_000;
  while (connections < n) {
    if (Date.now() > until) throw new Error("the HMR client did not connect");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const text = () => page.locator("p.label").textContent();
const reloaded = () => page.evaluate(() => !(window as unknown as { __mark?: number }).__mark);

beforeAll(async () => {
  root = writeProject(files);
  server = await startDev(root);
  page = await (await chrome()).newPage();
  page.on("console", (m) => {
    if (m.text().includes("[vite] connected")) connections++;
    if (m.text().includes("[vite] hot updated")) hotUpdates.push(m.text());
  });
  await page.goto(server.url);
  await page.waitForSelector("p.label");
  await connected(1);
});

afterAll(async () => {
  await page?.close();
  await server?.close();
  await closeChrome();
  cleanup();
});

async function prepareState() {
  await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
  await page.click("button");
  await page.click("button");
  await page.fill("input.draft", "typed");
  expect(await text()).toBe("Count: 2");
}

describe("hot module replacement", () => {
  it("a changed render() updates the page in place, keeping state and untouched DOM (HMR-1)", async () => {
    await prepareState();
    editFile(root, "src/CounterApp.ts", (c) => c.replace("Count: ", "Clicks: "));
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 2");
    expect(await reloaded()).toBe(false);
  });

  it("a changed method of a ViewModel applies to the live instance", async () => {
    hotUpdates.length = 0;
    editFile(root, "src/CounterAppViewModel.ts", (c) => c.replace("this.count += 1", "this.count += 10"));
    await hotUpdated("CounterAppViewModel.ts");
    await page.click("button");
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 12");
    expect(await reloaded()).toBe(false);
  });

  it("changed styles of a UI element are adopted by its shadow root", async () => {
    editFile(root, "src/ui/Badge.ts", (c) => c.replace("rgb(255, 0, 0)", "rgb(0, 0, 255)"));
    await page.waitForFunction(() => {
      const span = document.querySelector("x-badge")?.shadowRoot?.querySelector("span");
      return span && getComputedStyle(span).color === "rgb(0, 0, 255)";
    });
    expect(await reloaded()).toBe(false);
  });

  it("a changed field reloads the page, since live instances cannot get it (HMR-3)", async () => {
    await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
    editFile(root, "src/CounterAppViewModel.ts", (c) => c.replace("count = 0", "count = 100"));
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 100");
    expect(await reloaded()).toBe(true);
  });

  it("a changed constructor reloads the page, since live instances were built by the old one (HMR-3)", async () => {
    await connected(2);
    await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
    editFile(root, "src/CounterAppViewModel.ts", (c) => c.replace("increment() {", "constructor() { void 0; }\n  increment() {"));
    await page.waitForFunction(() => !(window as unknown as { __mark?: number }).__mark);
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 100");
  });

  it("a class with #private members reloads the page, since methods using them cannot move to the live class (HMR-3)", async () => {
    await connected(3);
    await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
    editFile(root, "src/CounterAppViewModel.ts", (c) =>
      c.replace("increment() {", "#step = 1;\n  increment() {").replace("this.count += 10", "this.count += this.#step"),
    );
    await page.waitForFunction(() => !(window as unknown as { __mark?: number }).__mark);
    await page.waitForSelector("p.label");
    await page.click("button");
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 101");
  });

  it("a wiring error is reported by the dev server, and fixing it recovers (HMR-3)", async () => {
    await connected(4);
    editFile(root, "src/CounterApp.ts", (c) => c.replace("@container<[typeof Impl], []>()", "@container<[], []>()"));
    // The dev server reports the error; a connected page shows it in Vite's overlay.
    await expect
      .poll(async () => (await fetch(`${server.url}/@earkeep/registry`)).text(), { timeout: 15_000 })
      .toContain("Needs does not match");
    // The page has settled once the overlay shows; a mark set before that could be lost to a late reload.
    await page.waitForSelector("vite-error-overlay", { timeout: 10_000 });
    await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
    editFile(root, "src/CounterApp.ts", (c) => c.replace("@container<[], []>()", "@container<[typeof Impl], []>()"));
    await page.waitForFunction(() => !(window as unknown as { __mark?: number }).__mark);
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 100");
  });
  it("moving a view's services into a services file, and editing that file, reload the page: the overlay is placed again (HMR-3)", async () => {
    await connected(6);
    await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
    editFile(root, "src/CounterAppViewModel.ts", (c) => c.replace("count = 100", "count = 200"));
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 200");
    await connected(7);
    await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
    writeFileSync(join(root, "src/counter.services.ts"), `export { CounterAppViewModel } from "./CounterAppViewModel";\n`);
    editFile(root, "src/CounterApp.ts", (c) =>
      c
        .replace('import type { CounterAppViewModel as Impl } from "./CounterAppViewModel";\n', "")
        .replace("@container<[typeof Impl], []>()", '@container<[typeof import("./counter.services.ts")], []>()'),
    );
    await page.waitForFunction(() => !(window as unknown as { __mark?: number }).__mark);
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 200");
    await connected(8);
    // A constructing function in the services file: its body cannot be swapped into the live overlay, so the page reloads.
    writeFileSync(
      join(root, "src/counter.services.ts"),
      `import { CounterAppViewModel as Model } from "./CounterAppViewModel";
export const counter = (): Model => { const m = new Model(); m.count = 300; return m; };\n`,
    );
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 300");
    await connected(9);
    // Editing the body again, with the exports and the wiring as they were, reloads the page too.
    await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
    editFile(root, "src/counter.services.ts", (c) => c.replace("m.count = 300", "m.count = 400"));
    await page.waitForFunction(() => !(window as unknown as { __mark?: number }).__mark);
    await page.waitForFunction(() => document.querySelector("p.label")?.textContent === "Clicks: 400");
  }, 90_000);
});
