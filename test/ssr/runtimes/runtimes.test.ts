/**
 * The test app built for the server once, run where servers run: Node and Bun (each in a process of its own) and
 * Cloudflare's workerd (through Miniflare), each rendering a page for many users at once. Then a page rendered on
 * the server hydrates in Chrome.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import type { Browser } from "playwright-core";
import { chrome } from "@earkeep/framework/chrome";
import { buildApp, type Built } from "./build.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
/** The pinned bun of the nearest node_modules up from here (this repository's, or a monorepo's). */
function findBun(): string {
  for (let dir = here; dir !== dirname(dir); dir = dirname(dir)) {
    const bin = join(dir, "node_modules/.bin/bun");
    if (existsSync(bin)) return bin;
  }
  throw new Error("bun is not installed: npm install bun");
}
const bun = findBun();
const users = Array.from({ length: 20 }, (_, i) => `user${i}`);
let built: Built;

beforeAll(async () => {
  built = await buildApp();
}, 120_000);

/** Each user's page shows that user, their path and their items, and hands over their state only. */
function expectOwnPages(pages: string[]) {
  expect(pages).toHaveLength(users.length);
  pages.forEach((html, i) => {
    const user = users[i];
    expect(html).toContain(`<h1>Items of ${user}</h1>`);
    expect(html).toContain(`<p class="path" style="font-size:12px" data-user="${user}">/u/${user}</p>`);
    expect(html).toContain(`<button>Hello ${user}</button>`);
    expect(html).toContain("<x-late-badge><b>late</b>");
    expect(html).toContain('<template shadowrootmode="open">');
    const state = JSON.parse(/<script type="application\/json" id="earkeep-state">(.*?)<\/script>/.exec(html)![1]);
    const items = Object.entries(state).find(([key]) => key.endsWith("/items_model#ItemsModel"))![1] as { user: string };
    expect(items.user).toBe(user);
    for (const other of users) if (other !== user) expect(html).not.toContain(`Hello ${other}<`);
  });
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(command, args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      error ? reject(new Error(stderr || error.message)) : resolve(stdout),
    ),
  );
}

const renderMany = (command: string) =>
  run(command, [join(here, "render_many.mjs"), built.server, join(built.client, "index.html"), ...users]);

describe("rendering many pages at once", () => {
  it("in Node (SSR-20)", async () => {
    expectOwnPages(JSON.parse(await renderMany(process.execPath)));
  }, 60_000);

  it("in Bun (SSR-20)", async () => {
    expectOwnPages(JSON.parse(await renderMany(bun)));
  }, 60_000);

  it("in Cloudflare Workers (workerd) (SSR-19, SSR-20)", async () => {
    const mf = new Miniflare({
      modules: [{ type: "ESModule", path: built.server, contents: readFileSync(built.server, "utf8") }],
      modulesRoot: dirname(built.server),
      compatibilityDate: "2026-08-01",
      compatibilityFlags: ["nodejs_compat"],
      bindings: {
        PAGE: readFileSync(join(built.client, "index.html"), "utf8"),
        RESUME: readFileSync(join(built.client, "earkeep-resume.json"), "utf8"),
      },
    });
    try {
      const pages = await Promise.all(
        users.map(async (user) =>
          (await mf.dispatchFetch(`https://app.test/u/${user}`, { headers: { cookie: `session=${user}` } })).text(),
        ),
      );
      expectOwnPages(pages);
    } finally {
      await mf.dispose();
    }
  }, 60_000);
});

describe("a Worker's module", () => {
  it("imports node:async_hooks from the runtime and nothing of node:http or node:fs, which ssr/node would bring (SSR-19)", () => {
    const imported = new Set(
      [...readFileSync(built.server, "utf8").matchAll(/(?:from|import|require)\s*\(?\s*["'](node:[^"']+)["']/g)].map((m) => m[1]),
    );
    expect(imported).toContain("node:async_hooks");
    expect([...imported].filter((m) => /^node:(http|https|fs|path|net)/.test(m))).toEqual([]);
  });
});

describe("Cloudflare Workers without the nodejs_compat flag", () => {
  it("cannot load the renderer, which needs node:async_hooks to keep each page's globals apart (SSR-19)", async () => {
    const mf = new Miniflare({
      modules: [{ type: "ESModule", path: built.server, contents: readFileSync(built.server, "utf8") }],
      modulesRoot: dirname(built.server),
      compatibilityDate: "2026-08-01",
      bindings: {
        PAGE: readFileSync(join(built.client, "index.html"), "utf8"),
        RESUME: readFileSync(join(built.client, "earkeep-resume.json"), "utf8"),
      },
    });
    try {
      await expect(mf.ready).rejects.toThrow(/node:async_hooks/);
    } finally {
      await mf.dispose().catch(() => {});
    }
  }, 60_000);
});

describe("memory across many requests", () => {
  /** 2,000 pages, 50 at a time, every tenth failing: each page's document and window must be collected once
   * the renders are over, and the heap must not grow with them. */
  const leak = async (command: string, args: string[]) => {
    const report = JSON.parse(
      await run(command, [...args, join(here, "leak.mjs"), built.server, join(built.client, "index.html"), "40", "50"]),
    );
    expect(report).toMatchObject({ rendered: 2000, watched: 4000, alive: 0, pages: [] });
    // A leak of a single kilobyte a page would be 2 MB.
    expect(report.growth).toBeLessThan(2 * 1024 * 1024);
  };

  it("in Node", () => leak(process.execPath, ["--expose-gc"]), 120_000);

  it("in Bun", () => leak(bun, []), 120_000);

  // workerd reports no heap size to a Worker, so there it is the pages that count. One may stay: workerd's
  // collector scans its C++ stack conservatively, and a stale word that looks like a pointer to some object of a
  // page (an exception's captured stack, an event) keeps that page, as heap snapshots show. A stack holds few such
  // words, so it cannot grow with traffic; a leak of our own keeps every page.
  it("in Cloudflare Workers (workerd)", async () => {
    const flags = process.env.MINIFLARE_WORKERD_V8_FLAGS;
    process.env.MINIFLARE_WORKERD_V8_FLAGS = "--expose-gc";
    const root = dirname(built.server);
    const module = (name: string, path: string) => ({
      type: "ESModule" as const,
      path: join(root, name),
      contents: readFileSync(path, "utf8"),
    });
    const mf = new Miniflare({
      modules: [
        module("leak_worker.mjs", join(here, "leak_worker.mjs")),
        module("leak_core.mjs", join(here, "leak_core.mjs")),
        module("server.js", built.server),
      ],
      modulesRoot: root,
      compatibilityDate: "2026-08-01",
      compatibilityFlags: ["nodejs_compat"],
      bindings: {
        PAGE: readFileSync(join(built.client, "index.html"), "utf8"),
        RESUME: readFileSync(join(built.client, "earkeep-resume.json"), "utf8"),
      },
    });
    try {
      await mf.dispatchFetch("https://app.test/warm?perRound=50");
      for (let i = 0; i < 40; i++) await mf.dispatchFetch("https://app.test/round?perRound=50");
      const report = (await (await mf.dispatchFetch("https://app.test/report")).json()) as { pages: number[] };
      expect(report).toMatchObject({ rendered: 2000, watched: 4000 });
      expect(report.pages.length, `${report.pages.length} pages kept`).toBeLessThanOrEqual(1);
    } finally {
      await mf.dispose();
      if (flags === undefined) delete process.env.MINIFLARE_WORKERD_V8_FLAGS;
      else process.env.MINIFLARE_WORKERD_V8_FLAGS = flags;
    }
  }, 120_000);
});

describe("in the browser", () => {
  let server: ChildProcess;
  let url: string;
  let browser: Browser;

  beforeAll(async () => {
    server = spawn(process.execPath, [join(here, "serve.mjs"), built.server, built.client], { stdio: ["ignore", "pipe", "inherit"] });
    url = await new Promise<string>((resolve) => server.stdout!.once("data", (d) => resolve(String(d).trim())));
    browser = await chrome();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    server?.kill();
  });

  it("resumes the rendered page without fetching again or mismatches, and stays interactive (SSR-6, SSR-12)", async () => {
    const tab = await browser.newPage();
    const messages: string[] = [];
    tab.on("console", (m) => messages.push(m.text()));
    tab.on("pageerror", (e) => messages.push(e.message));
    await tab.context().addCookies([{ name: "session", value: "ada", url }]);
    // Mark the server-rendered nodes before any script runs, to see they are kept.
    await tab.addInitScript(() => {
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") document.querySelector("h1")?.setAttribute("data-from-server", "");
      });
    });
    await tab.goto(`${url}/u/ada`);
    // Nothing of the app has loaded: the page is the server's, and asleep until an event reaches an element.
    await tab.waitForSelector("h1[data-from-server]");
    expect(await tab.evaluate(() => customElements.get("x-items-app"))).toBeUndefined();
    expect(await tab.locator("x-pill").evaluate((el) => getComputedStyle(el.shadowRoot!.querySelector("span")!).color)).toBe(
      "rgb(0, 128, 0)",
    );
    // The click wakes the host on its path: its module loads, adopts the server's nodes, and the click is replayed.
    await tab.click("text=Hello ada");
    await tab.waitForSelector("li.done >> text=Hello ada");
    expect(await tab.locator("h1[data-from-server]").textContent()).toBe("Items of ada");
    expect(JSON.parse(await (await fetch(`${url}/__hits`)).text())).toEqual([]);
    // No server render any more: the page the browser got says nothing of one.
    expect(await tab.evaluate(() => document.documentElement.getAttribute("data-earkeep-render"))).toBeNull();
    expect(messages.filter((m) => /mismatch|error/i.test(m))).toEqual([]);
    await tab.close();
  }, 60_000);

  it("swaps the server's <style> of a shadow root for the shared adopted stylesheet once the root is adopted (SSR-9)", async () => {
    const tab = await browser.newPage();
    await tab.context().addCookies([{ name: "session", value: "ada", url }]);
    await tab.goto(`${url}/u/ada`);
    const pill = tab.locator("x-pill").first();
    // As served: a <style> in the declarative shadow root, nothing adopted.
    expect(
      await pill.evaluate((el) => [el.shadowRoot!.querySelectorAll("style").length, el.shadowRoot!.adoptedStyleSheets.length]),
    ).toEqual([1, 0]);
    await tab.click("text=Hello ada");
    await tab.waitForFunction(() => {
      const root = document.querySelector("x-pill")?.shadowRoot;
      return !!root && root.querySelectorAll("style").length === 0 && root.adoptedStyleSheets.length === 1;
    });
    await tab.close();
  }, 60_000);
});
