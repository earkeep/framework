import { describe, it, expect, beforeEach, afterEach, afterAll } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { chrome, cleanup, closeChrome, editFile, recordMessages, startDev, waitUntil, writeProject } from "./helpers.ts";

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
/** What this test's page has reported; a new object per page, so a page left over from a failed test cannot count. */
let seen = { connections: 0, hotUpdates: [] as string[] };
let sent: ReturnType<typeof recordMessages>;

type Marked = { __mark?: number };
/** Mark the page; a navigation that lands while the page evaluates destroys its context, so try again on the new one. */
const mark = () =>
  waitUntil(
    () =>
      page
        .evaluate(() => ((window as unknown as Marked).__mark = 1))
        .then(
          () => true,
          () => false,
        ),
    "the page to take a mark",
  );
const label = (expected: string) => page.waitForFunction((t) => document.querySelector("p.label")?.textContent === t, expected);

/** Wait until Vite reports the hot update of `file`. */
async function hotUpdated(file: string) {
  await waitUntil(() => seen.hotUpdates.some((m) => m.includes(file)), `a hot update of ${file}`);
  seen.hotUpdates.length = 0;
}

/** Run `change` (an edit) and wait for the page to reload: the mark set before it is gone, and the reloaded page's
 * HMR client has connected, so the next edit cannot be missed. Counted from now, not from the page's first load, so
 * how many reloads an earlier step made does not matter. */
async function reloadedBy(change: () => void) {
  const { connections: before } = seen;
  const mine = seen;
  await mark();
  change();
  await page.waitForFunction(() => !(window as unknown as Marked).__mark);
  await waitUntil(() => mine.connections > before, "the reloaded page's HMR client to connect");
}

const text = () => page.locator("p.label").textContent();
const reloaded = () => page.evaluate(() => !(window as unknown as Marked).__mark);

/** A fresh project, dev server and page for every test, so none depends on what an earlier one left behind. */
async function open(project: Record<string, string> = files) {
  const mine = (seen = { connections: 0, hotUpdates: [] as string[] });
  root = writeProject(project);
  server = await startDev(root);
  sent = recordMessages(server);
  page = await (await chrome()).newPage();
  page.on("console", (m) => {
    if (m.text().includes("[vite] connected")) mine.connections++;
    if (m.text().includes("[vite] hot updated")) mine.hotUpdates.push(m.text());
  });
  await page.goto(server.url);
  await page.waitForSelector("p.label");
  await waitUntil(() => mine.connections >= 1, "the HMR client to connect");
}

afterEach(async () => {
  await page?.close();
  await server?.close();
  cleanup();
});

afterAll(closeChrome);

async function prepareState() {
  await mark();
  await page.click("button");
  await page.click("button");
  await page.fill("input.draft", "typed");
  expect(await text()).toBe("Count: 2");
}

/** The counter view with its services in `counter.services.ts` from the start. */
const withServices = (body: string): Record<string, string> => ({
  ...files,
  "src/CounterApp.ts": files["src/CounterApp.ts"]
    .replace('import type { CounterAppViewModel as Impl } from "./CounterAppViewModel";\n', "")
    .replace("@container<[typeof Impl], []>()", '@container<[typeof import("./counter.services.ts")], []>()'),
  "src/counter.services.ts": body,
});
const plainServices = `export { CounterAppViewModel } from "./CounterAppViewModel";\n`;
const constructing = (n: number) => `import { CounterAppViewModel as Model } from "./CounterAppViewModel";
export const counter = (): Model => { const m = new Model(); m.count = ${n}; return m; };\n`;

describe("hot module replacement", () => {
  beforeEach(() => open(), 120_000);

  it("a changed render() updates the page in place, keeping state and untouched DOM (HMR-1)", async () => {
    await prepareState();
    editFile(root, "src/CounterApp.ts", (c) => c.replace("Count: ", "Clicks: "));
    await label("Clicks: 2");
    expect(await reloaded()).toBe(false);
  });

  it("a changed method of a ViewModel applies to the live instance", async () => {
    await mark();
    editFile(root, "src/CounterAppViewModel.ts", (c) => c.replace("this.count += 1", "this.count += 10"));
    await hotUpdated("CounterAppViewModel.ts");
    await page.click("button");
    await label("Count: 10");
    expect(await reloaded()).toBe(false);
  });

  it("changed styles of a UI element are adopted by its shadow root", async () => {
    await mark();
    editFile(root, "src/ui/Badge.ts", (c) => c.replace("rgb(255, 0, 0)", "rgb(0, 0, 255)"));
    await page.waitForFunction(() => {
      const span = document.querySelector("x-badge")?.shadowRoot?.querySelector("span");
      return span && getComputedStyle(span).color === "rgb(0, 0, 255)";
    });
    expect(await reloaded()).toBe(false);
  });

  it("a changed field reloads the page, since live instances cannot get it (HMR-3)", async () => {
    await reloadedBy(() => editFile(root, "src/CounterAppViewModel.ts", (c) => c.replace("count = 0", "count = 100")));
    await label("Count: 100");
  });

  it("a changed constructor reloads the page, since live instances were built by the old one (HMR-3)", async () => {
    await reloadedBy(() =>
      editFile(root, "src/CounterAppViewModel.ts", (c) => c.replace("increment() {", "constructor() { void 0; }\n  increment() {")),
    );
    await label("Count: 0");
  });

  it("a class with #private members reloads the page, since methods using them cannot move to the live class (HMR-3)", async () => {
    await reloadedBy(() =>
      editFile(root, "src/CounterAppViewModel.ts", (c) =>
        c.replace("increment() {", "#step = 1;\n  increment() {").replace("this.count += 1", "this.count += this.#step"),
      ),
    );
    await page.click("button");
    await label("Count: 1");
  });

  it("a wiring error is reported by the dev server, and fixing it recovers (HMR-3)", async () => {
    editFile(root, "src/CounterApp.ts", (c) => c.replace("@container<[typeof Impl], []>()", "@container<[], []>()"));
    // The dev server reports the error; a connected page shows it in Vite's overlay.
    await waitUntil(
      async () => (await (await fetch(`${server.url}/@earkeep/registry`)).text()).includes("Needs does not match"),
      "the registry to report the wiring error",
    );
    // The edit makes the server send a reload, and Vite sends the error itself to the pages connected at that moment,
    // so a page that was mid-reload never hears it. Load the page again until it shows the overlay: once it does it has
    // settled, and a mark set after that cannot be lost to a late reload.
    let loaded = Date.now();
    await waitUntil(async () => {
      if ((await page.locator("vite-error-overlay").count()) > 0) return true;
      if (Date.now() - loaded >= 5000) {
        loaded = Date.now();
        await page.goto(server.url).catch(() => {});
      }
      return false;
    }, "the page to show Vite's error overlay");
    await reloadedBy(() =>
      editFile(root, "src/CounterApp.ts", (c) => c.replace("@container<[], []>()", "@container<[typeof Impl], []>()")),
    );
    await label("Count: 0");
  });

  it("moving a view's services into a services file reloads the page: the overlay is placed again (HMR-3)", async () => {
    await reloadedBy(() => {
      writeFileSync(join(root, "src/counter.services.ts"), plainServices);
      editFile(root, "src/CounterApp.ts", (c) =>
        c
          .replace('import type { CounterAppViewModel as Impl } from "./CounterAppViewModel";\n', "")
          .replace("@container<[typeof Impl], []>()", '@container<[typeof import("./counter.services.ts")], []>()'),
      );
    });
    await label("Count: 0");
    // The new file and the wiring edit each told the page to reload (two events): let both land and the page reconnect
    // after each, so a late one cannot wipe the next mark and make that step pass on the wrong reload.
    await waitUntil(() => sent.count("full-reload") >= 2, "the server to send both reloads");
    // Quick reloads can share one reconnect, so count none: load the page once more, now that nothing more is coming.
    const connectedBefore = seen.connections;
    await page.goto(server.url);
    await waitUntil(() => seen.connections > connectedBefore, "the page to connect after the last reload");
    // The file that appeared while the server ran is tracked as a services file: editing it reloads the page too.
    await reloadedBy(() => writeFileSync(join(root, "src/counter.services.ts"), constructing(500)));
    await label("Count: 500");
  });
});

describe("a services file (HMR-3)", () => {
  it("a constructing function in it cannot be swapped into the live overlay, so the page reloads", async () => {
    await open(withServices(plainServices));
    await reloadedBy(() => writeFileSync(join(root, "src/counter.services.ts"), constructing(300)));
    await label("Count: 300");
  }, 120_000);

  it("editing the body of a constructing function, with the exports and the wiring as they were, reloads the page too", async () => {
    await open(withServices(constructing(300)));
    await label("Count: 300");
    await reloadedBy(() => editFile(root, "src/counter.services.ts", (c) => c.replace("m.count = 300", "m.count = 400")));
    await label("Count: 400");
  }, 120_000);
});
