import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chrome, cleanup, closeChrome, startDev, viteConfig, writeProject } from "./helpers.ts";
import earkeep from "../../src/vite/index.ts";
import { resumeModule, resumeTables } from "../../src/resume/generate.ts";

const files = {
  "index.html": `<!doctype html><html><head></head><body><x-shop-app></x-shop-app></body></html>`,
  "src/ShopApp.ts": `
import { ViewElement, html, container } from "@earkeep/framework";
import type { ShopAppViewModel as Impl } from "./ShopAppViewModel";
export interface ShopAppViewModel { readonly name: string }
@container<[typeof Impl], []>()
export class ShopApp extends ViewElement<ShopAppViewModel> {
  render(vm: ShopAppViewModel) { return html\`<p>\${vm.name}</p><x-price-badge amount="3"></x-price-badge>\`; }
}`,
  "src/ShopAppViewModel.ts": `
import type { ShopAppViewModel as ViewModel } from "./ShopApp";
export class ShopAppViewModel implements ViewModel { name = "Ada"; }`,
  "src/ui/PriceBadge.ts": `
import { UIElement, html } from "@earkeep/framework";
export class PriceBadge extends UIElement<{ amount: string }> {
  render({ amount }: { amount: string }) { return html\`<span>\${amount}</span>\`; }
}`,
};

afterAll(async () => {
  await closeChrome();
  cleanup();
});

async function dev(extra: Record<string, string> = {}, options = {}) {
  const server = await startDev(writeProject({ ...files, ...extra }), options);
  return server;
}

describe("resume tables and runtime entry", () => {
  it("BLD-19: the tables module holds the build id and the tags, sorted", async () => {
    const server = await dev();
    try {
      const { tables } = (await server.ssrLoadModule("virtual:earkeep/resume-tables")) as { tables: { v: number; tags: string[] } };
      expect(tables.tags).toEqual(["x-price-badge", "x-shop-app"]);
      expect(Number.isInteger(tables.v) && tables.v > 0).toBe(true);
    } finally {
      await server.close();
    }
  });

  it("BLD-19: the build id is the same for the same components and changes with a tag", async () => {
    const a = await dev();
    const b = await dev();
    const c = await dev({
      "src/ui/Extra.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Extra extends UIElement<{}> { render() { return html\`<i></i>\`; } }`,
    });
    try {
      const id = async (s: typeof a) => ((await s.ssrLoadModule("virtual:earkeep/resume-tables")) as { tables: { v: number } }).tables.v;
      expect(await id(a)).toBe(await id(b));
      expect(await id(c)).not.toBe(await id(a));
    } finally {
      await Promise.all([a.close(), b.close(), c.close()]);
    }
  });

  it("BLD-20: the runtime entry configures resuming with the tables, loads each element by tag, and exports wake", async () => {
    const server = await dev();
    try {
      const code = (await server.transformRequest("/@earkeep/resume"))!.code;
      expect(code).toContain("configureResume({ tables, load });");
      expect(code).toContain("earkeep:resume-tables");
      expect(code).toMatch(/"x-price-badge": \(\) => import\("[^"]*PriceBadge\.ts"\)/);
      expect(code).toMatch(/"x-shop-app": \(\) => Promise\.all\(\[import\("[^"]*ShopApp\.ts"\), import\("[^"]*ShopAppViewModel\.ts"\)/);
      // The core is reached only through a dynamic import, once an element is asked for.
      expect(code).not.toMatch(/^import [^\n]*internal/m);
      expect(code).toMatch(/import\("[^"]*internal[^"]*"\)\.then\(\(m\) => m\.__ekRegistry\(\{ components: \[\] \}\)\)/);
      expect(code).toMatch(/export \{[^}]*wake/);
      // A root the server did not draw is loaded.
      expect(code).toContain(`document.querySelector("x-shop-app")`);
    } finally {
      await server.close();
    }
  });

  it("BLD-20: an element's overlay modules load with it", () => {
    const code = resumeModule("t", "i", [{ tag: "x-a", file: "/a.ts", services: ["/s.ts"] }], null);
    expect(code).toContain(`"x-a": () => Promise.all([import("/a.ts"), import("/s.ts").catch(() => {})]).then(([m]) => m),`);
    expect(code).not.toContain("document.querySelector");
  });

  it("BLD-19: components sharing a tag are one table entry, one loader", () => {
    const els = [
      { tag: "x-b", file: "/b1.ts", services: [] },
      { tag: "x-a", file: "/a.ts", services: [] },
      { tag: "x-b", file: "/b2.ts", services: [] },
    ];
    expect(resumeTables(els, [1], []).tags).toEqual(["x-a", "x-b"]);
    expect(resumeTables(els, [1], []).v).not.toBe(resumeTables(els, [2], []).v);
    const code = resumeModule("t", "i", els, null);
    expect(code.match(/"x-b":/g)).toHaveLength(1);
    expect(code.indexOf('"x-a"')).toBeLessThan(code.indexOf('"x-b"'));
  });

  it("BLD-21: with server rendering the page loads the runtime entry, not the registry; without it, the registry", async () => {
    const on = await dev();
    const off = await dev({}, { serverRender: false });
    try {
      expect(await on.transformIndexHtml("/", files["index.html"])).toContain(`src="/@earkeep/resume"`);
      expect(await on.transformIndexHtml("/", files["index.html"])).not.toContain("registry");
      expect(await off.transformIndexHtml("/", files["index.html"])).toContain(`src="/@earkeep/registry"`);
    } finally {
      await Promise.all([on.close(), off.close()]);
    }
  });

  it("BLD-21: a build writes earkeep-resume.json with the runtime entry's file and the tables; no element module is in the entry", async () => {
    const root = writeProject(files);
    const result = await build({ ...viteConfig(root), mode: "production", build: { write: false, minify: false } });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    const info = JSON.parse(String((outputs.find((o) => o.fileName === "earkeep-resume.json") as { source: string }).source));
    expect(info.tables.tags).toEqual(["x-price-badge", "x-shop-app"]);
    const chunk = outputs.find((o) => o.fileName === info.entry.slice(1)) as { code: string; isEntry: boolean; dynamicImports: string[] };
    expect(chunk.isEntry).toBe(true);
    // The browser's tables are the ones the file holds.
    // (the bundler may write the number in hex)
    const built = outputs.flatMap((o) => ("code" in o ? [...o.code.matchAll(/"v": (0x[0-9a-f]+|\d+),/g)].map((m) => Number(m[1])) : []));
    expect(built).toEqual([info.tables.v]);
    expect(chunk.code).toContain("wake");
    expect(chunk.dynamicImports.length).toBe(4); // the three element modules and the core
  });

  it("BLD-21: without server rendering the build writes no resume file", async () => {
    const root = writeProject(files);
    const result = await build({
      ...viteConfig(root, { serverRender: false }),
      mode: "production",
      build: { write: false, minify: false },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    expect(outputs.some((o) => o.fileName === "earkeep-resume.json")).toBe(false);
  });

  it("BLD-21: the server's own build writes no resume file", async () => {
    const root = writeProject(files);
    const result = await build({
      ...viteConfig(root),
      mode: "production",
      build: { write: false, minify: false, ssr: "src/ShopApp.ts" },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    expect(outputs.some((o) => o.fileName === "earkeep-resume.json")).toBe(false);
  });

  it("BLD-20: a project without a root loads no element up front", async () => {
    const server = await dev({
      "index.html": `<!doctype html><html><body></body></html>`,
      "src/ShopApp.ts": files["src/ShopApp.ts"]
        .replace("@container", "//")
        .replace(/ViewElement<ShopAppViewModel>/, "UIElement<{}>")
        .replace(/\(vm: ShopAppViewModel\)/, "()")
        .replace("ViewElement, html, container", "UIElement, html"),
    });
    try {
      const code = (await server.transformRequest("/@earkeep/resume"))!.code;
      expect(code).not.toContain("document.querySelector");
      // Its own modules still need the core ready to define their elements.
      expect(code).toContain("\nready();");
    } finally {
      await server.close();
    }
  });

  it("BLD-19: the build id changes when a template's markup changes", async () => {
    const a = await dev();
    const b = await dev({ "src/ui/PriceBadge.ts": files["src/ui/PriceBadge.ts"].replace("<span>", '<span class="edited">') });
    try {
      const id = async (s: typeof a) => ((await s.ssrLoadModule("virtual:earkeep/resume-tables")) as { tables: { v: number } }).tables.v;
      expect(await id(b)).not.toBe(await id(a));
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  });

  it("BLD-20: without lazy elements the entry loads the registry, which defines every element", async () => {
    const lazy = await dev();
    const eager = await dev({}, { lazyElements: false });
    try {
      expect((await lazy.transformRequest("/@earkeep/resume"))!.code).not.toContain("registry");
      const code = (await eager.transformRequest("/@earkeep/resume"))!.code;
      // Imported once resuming is configured, not hoisted above it.
      expect(code.indexOf("configureResume({")).toBeLessThan(code.lastIndexOf("import("));
      expect(code).toContain("registry");
    } finally {
      await Promise.all([lazy.close(), eager.close()]);
    }
  });

  it("BLD-19: a template edit in the dev server refreshes the tables", async () => {
    const root = writeProject(files);
    const server = await startDev(root);
    try {
      const id = async () => ((await server.ssrLoadModule("virtual:earkeep/resume-tables")) as { tables: { v: number } }).tables.v;
      const before = await id();
      writeFileSync(join(root, "src/ui/PriceBadge.ts"), files["src/ui/PriceBadge.ts"].replace("<span>", '<span class="edited">'));
      await expect.poll(id, { timeout: 15_000 }).not.toBe(before);
    } finally {
      await server.close();
    }
  });

  it("BLD-20: the entry chunk holds none of the framework's core", async () => {
    const root = writeProject(files);
    const result = await build({ ...viteConfig(root), mode: "production", build: { write: false, minify: false } });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    const info = JSON.parse(String((outputs.find((o) => o.fileName === "earkeep-resume.json") as { source: string }).source));
    const entry = outputs.find((o) => o.fileName === info.entry.replace(/^\//, "")) as { code: string; imports: string[] };
    expect(entry.code).not.toContain("class UIElement");
    expect(entry.code).not.toContain("registerOverlay");
    expect(entry.code.length).toBeLessThan(40_000);
    expect(entry.imports).toEqual([]);
  });

  it("BLD-21: earkeep-resume.json names the entry as a page loads it, with the base applied", async () => {
    const root = writeProject(files);
    const result = await build({ ...viteConfig(root), base: "/app/", mode: "production", build: { write: false, minify: false } });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    const info = JSON.parse(String((outputs.find((o) => o.fileName === "earkeep-resume.json") as { source: string }).source));
    expect(info.entry).toMatch(/^\/app\/assets\/resume-.*\.js$/);
  });

  it("BLD-19: the build id does not depend on the order components are found in", () => {
    const els = [{ tag: "x-a", file: "/a.ts", services: [] }];
    expect(resumeTables(els, [["A"], ["B"]], ["s1", "s2"]).v).toBe(resumeTables(els, [["B"], ["A"]], ["s2", "s1"]).v);
  });

  it("BLD-20: a client-only page whose root holds text or a noscript still gets its root", async () => {
    for (const inner of ["Loading...", "<noscript>enable scripts</noscript>"]) {
      const root = writeProject({
        ...files,
        "index.html": files["index.html"].replace("<x-shop-app></x-shop-app>", `<x-shop-app>${inner}</x-shop-app>`),
      });
      const server = await startDev(root);
      try {
        const page = await (await chrome()).newPage();
        await page.goto(server.url);
        await page.waitForSelector("x-shop-app p");
        expect(await page.textContent("x-shop-app p")).toBe("Ada");
        await page.close();
      } finally {
        await server.close();
      }
    }
  });

  it("BLD-19: on a hot update the tables are dropped after the edit has been read, not before", async () => {
    const root = writeProject(files);
    const events: string[] = [];
    const plugin = earkeep() as unknown as {
      configResolved(c: object): void;
      load(this: object, id: string): string | null;
      handleHotUpdate(ctx: object): Promise<unknown>;
    };
    plugin.configResolved({ root, mode: "development", command: "serve", isProduction: false, server: { port: 5173 } });
    plugin.load.call(
      {
        error: (m: string) => {
          throw new Error(m);
        },
        warn: () => {},
      },
      "\0earkeep:registry",
    );
    const file = join(root, "src/ShopApp.ts");
    await plugin.handleHotUpdate({
      file,
      read: async () => {
        await new Promise((r) => setTimeout(r, 20));
        events.push("read");
        return files["src/ShopApp.ts"];
      },
      modules: [],
      server: {
        moduleGraph: { getModuleById: () => ({}), invalidateModule: () => events.push("invalidate"), invalidateAll: () => {} },
        ws: { send: () => {} },
      },
    });
    expect(events.indexOf("read")).toBeLessThan(events.indexOf("invalidate"));
    expect(events).toContain("invalidate");
  });
});
