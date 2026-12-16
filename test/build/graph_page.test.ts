/** The graph page through the Vite plugin: the page, its data, the link from the gallery, and the update on an edit. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { cpSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { chrome, cleanup, closeChrome, editFile, startDev, writeProject } from "./helpers.ts";
import type { GraphData } from "../../src/graph.ts";

const app = join(import.meta.dirname, "../app");
let root: string;
let server: Awaited<ReturnType<typeof startDev>>;
let bare: Awaited<ReturnType<typeof startDev>>;
let off: Awaited<ReturnType<typeof startDev>>;
let page: Page;
const errors: string[] = [];

const data = async (base = server.url, route = "/__graph") => (await (await fetch(`${base}${route}/data.json`)).json()) as GraphData;

beforeAll(async () => {
  root = writeProject({});
  // Without a tsconfig the framework's types do not resolve in the copy, so the bound view (it needs an element's declared events) stays out.
  cpSync(join(app, "src"), join(root, "src"), {
    recursive: true,
    filter: (from) => !from.endsWith("bind_host.ts") && !from.endsWith("private_state.ts"),
  });
  cpSync(join(app, "index.html"), join(root, "index.html"));
  const external = ["asyncinject/*", "templates/*", "jsx/*", "lifetimes/*"];
  server = await startDev(root, { external, gallery: {} });
  // The graph without the gallery, on a route of its own, and switched off.
  bare = await startDev(root, { external, gallery: false, graph: { route: "/g" } });
  off = await startDev(root, { external, graph: false });
  page = await (await chrome()).newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => errors.push(e.message));
}, 90_000);

afterAll(async () => {
  await page?.close();
  await server?.close();
  await bare?.close();
  await off?.close();
  await closeChrome();
  cleanup();
});

describe("the data", () => {
  it("is the graph of the app (GAL-17)", async () => {
    const g = await data();
    expect(g.nodes.some((n) => n.kind === "view")).toBe(true);
    expect(g.edges.some((e) => e.kind === "uses")).toBe(true);
    expect(g.dir).toBe(realpathSync(root));
  });

  it("has the ViewModel interfaces folded into labelled edges (GAL-27)", async () => {
    const g = await data();
    expect(g.nodes.some((n) => n.kind === "viewmodel")).toBe(false);
    expect(g.edges.some((e) => e.kind === "uses" && e.label)).toBe(true);
  });

  it("is served without the gallery when asked for, on the route given, and not at all when off (GAL-17)", async () => {
    expect((await data(bare.url, "/g")).nodes.length).toBeGreaterThan(0);
    expect((await fetch(`${bare.url}/__graph/data.json`)).headers.get("content-type")).not.toContain("json");
    expect((await fetch(`${off.url}/__graph/data.json`)).headers.get("content-type")).not.toContain("json");
  });
});

describe("the page", () => {
  it("draws the graph, with a way back to the gallery", async () => {
    await page.goto(`${server.url}/__graph`);
    await page.waitForSelector(".eg-node");
    expect(await page.locator(".eg-node").count()).toBe((await data()).nodes.length);
    expect(await page.locator(".eg-home").getAttribute("href")).toBe("/__gallery");
    await page.evaluate(() => {
      const rect = document.querySelector(".eg-node rect")!;
      for (const type of ["pointerdown", "pointerup"])
        rect.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1 }));
    });
    await page.waitForSelector(".eg-details h2");
  });

  it("has no way back without the gallery", async () => {
    await page.goto(`${bare.url}/g/`);
    await page.waitForSelector(".eg-node");
    expect(await page.locator(".eg-home").count()).toBe(0);
  });

  it("is linked from the gallery's entry only when the graph is on", async () => {
    const entry = async (s: typeof server) => (await s.transformRequest("virtual:earkeep/gallery"))!.code;
    expect(await entry(server)).toContain('"graph":"/__graph"');
    expect(await entry(off)).toContain('"graph":null');
  });

  it("is linked from the gallery's index", async () => {
    await page.goto(`${server.url}/__gallery`);
    await page.waitForSelector(".ek-index");
    expect(await page.locator('.ek-index a[href="/__graph"]').count()).toBe(1);
  });

  it("draws again when a source file changes", async () => {
    await page.goto(`${server.url}/__graph`);
    await page.waitForSelector(".eg-node");
    const before = await page.locator(".eg-node").count();
    // A new element: a node more once the page is told (or reloaded).
    editFile(
      root,
      "src/ui/tag_chip.ts",
      (code) =>
        code +
        "\nexport class ExtraChip extends UIElement<{ label: string }> { render({ label }: { label: string }) { return html`<i>${label}</i>`; } }\n",
    );
    await page.waitForFunction((n) => document.querySelectorAll(".eg-node").length > n, before);
    expect(errors).toEqual([]);
  });
});
