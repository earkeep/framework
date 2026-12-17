import { describe, it, expect, afterAll } from "vitest";
import { build, createLogger } from "vite";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chrome, cleanup, closeChrome, startDev, viteConfig, writeProject } from "./helpers.ts";
import earkeep from "../../src/vite/index.ts";
import { resumeModule, resumeTables } from "../../src/resume/generate.ts";
import { WIRE_FORMAT, fnv1a } from "../../src/resume/wire.ts";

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
      expect(code).toMatch(/import\("[^"]*internal[^"]*"\)\.then\(\(m\) => m\.__ekRegistry\(\{ components: \[\] \}\), /);
      expect(code).toMatch(/export \{[^}]*wake/);
      // A root the server did not draw is loaded.
      expect(code).toContain(`["x-shop-app"].forEach(wakeRoot)`);
    } finally {
      await server.close();
    }
  });

  it("BLD-20: an element's overlay modules load with it", () => {
    const code = resumeModule("t", "i", [{ tag: "x-a", file: "/a.ts", services: ["/s.ts"] }], []);
    expect(code).toContain(`"x-a": () => Promise.all([import("/a.ts"), import("/s.ts").catch(() => {})]).then(([m]) => m),`);
    expect(code).not.toContain("document.querySelector");
  });

  it("BLD-18: the tables list the events the templates bind beyond the ten, sorted: a declared custom one, a bind's own, not a document's", async () => {
    const extra = {
      "src/ui/Picker.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Picker extends UIElement<{}, { pick: string }> {
  render() { return html\`<b @dblclick=\${() => {}} @click=\${() => {}}></b>\`; }
}`,
      // A bind on a text input listens for input and compositionend; the ten hold the first.
      "src/ShopApp.ts": files["src/ShopApp.ts"].replace("readonly name", "name").replace("<p>${vm.name}</p>", "<input bind=${vm.name}>"),
      "src/ui/Menu.ts": `
import { UIElement, html } from "@earkeep/framework";
import "./Picker.ts";
export class Menu extends UIElement<{}> {
  render() {
    return html\`<x-picker @pick.prevent=\${(e: CustomEvent<string>) => void e} @document:keydown=\${() => {}}></x-picker>
      <p @wheel.passive=\${() => {}} @window:resize=\${() => {}} @document:scroll.prevent=\${() => {}}></p>\`;
  }
}`,
    };
    const server = await dev(extra);
    try {
      const { tables } = (await server.ssrLoadModule("virtual:earkeep/resume-tables")) as {
        tables: { events: string[]; blocking: string[] };
      };
      expect(tables.events).toEqual(["compositionend", "dblclick", "pick", "resize", "scroll", "wheel"]);
      // Only the ones a template binds with .prevent are not passive: a listener of the document or the window counts.
      expect(tables.blocking).toEqual(["pick", "scroll"]);
    } finally {
      await server.close();
    }
    const root = writeProject({ ...files, ...extra });
    const result = await build({ ...viteConfig(root), mode: "production", build: { write: false, minify: false } });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    const info = JSON.parse(String((outputs.find((o) => o.fileName === "earkeep-resume.json") as { source: string }).source));
    expect(info.tables.events).toEqual(["compositionend", "dblclick", "pick", "resize", "scroll", "wheel"]);
    expect(info.tables.blocking).toEqual(["pick", "scroll"]);
  });

  it("BLD-18: an app that binds only the ten lists none, and an event name the bootstrap cannot hold is refused", () => {
    const els = [{ tag: "x-a", file: "/a.ts", services: [] }];
    expect(resumeTables(els, [], [], ["click", "keyup"]).events).toEqual([]);
    expect(resumeTables(els, [], [], ["b", "a", "b"]).events).toEqual(["a", "b"]);
    // The ones some template binds with .prevent are the blocking ones.
    expect(resumeTables(els, [], [], ["b", "a", "c"], ["c", "click"]).blocking).toEqual(["c"]);
    expect(resumeTables(els, [], [], ["a"]).blocking).toEqual([]);
  });

  it("BLD-18: an event name the bootstrap cannot hold is left out of the tables with a warning, not an error", () => {
    const els = [{ tag: "x-a", file: "/a.ts", services: [] }];
    const warnings: string[] = [];
    const tables = resumeTables(els, [], [], ["ok", 'x" y', "caf\u00e9", "a$b"], ["caf\u00e9"], (m) => warnings.push(m));
    expect(tables.events).toEqual(["ok"]);
    expect(tables.blocking).toEqual([]);
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toMatch(/cannot listen for/);
    expect(warnings[0]).toContain("wakes on load");
    // Without a place to say it, it is left out as well.
    expect(resumeTables(els, [], [], ["a b"]).events).toEqual([]);
  });

  it("BLD-18: a build that binds an event name outside the bootstrap's alphabet leaves it out and says so once", async () => {
    const root = writeProject({
      ...files,
      "src/ui/Odd.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Odd extends UIElement<{}> {
  render() { return html\`<b @caf\u00e9=\${() => {}} @fine=\${() => {}}></b>\`; }
}`,
    });
    const warnings: string[] = [];
    const customLogger = { ...createLogger(), warn: (m: string) => void warnings.push(m) };
    const result = await build({ ...viteConfig(root), mode: "production", customLogger, build: { write: false, minify: false } });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    const info = JSON.parse(String((outputs.find((o) => o.fileName === "earkeep-resume.json") as { source: string }).source));
    expect(info.tables.events).toEqual(["fine"]);
    expect(warnings.filter((m) => m.includes("@caf\u00e9") && m.includes("cannot listen for"))).toHaveLength(1);
  });

  it("BLD-19: components sharing a tag are one table entry, one loader", () => {
    const els = [
      { tag: "x-b", file: "/b1.ts", services: [] },
      { tag: "x-a", file: "/a.ts", services: [] },
      { tag: "x-b", file: "/b2.ts", services: [] },
    ];
    expect(resumeTables(els, [1], []).tags).toEqual(["x-a", "x-b"]);
    expect(resumeTables(els, [1], []).v).not.toBe(resumeTables(els, [2], []).v);
    // The wire format is part of what the id covers: a record of an older format is never read as the current one.
    expect(resumeTables(els, [1], []).v).toBe(fnv1a(JSON.stringify([WIRE_FORMAT, ["x-a", "x-b"], ["1"], []])));
    const code = resumeModule("t", "i", els, []);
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

  it("BLD-21: the runtime entry exports wake under that name, whatever else the page's script imports of its chunk", async () => {
    const root = writeProject({
      ...files,
      "index.html": files["index.html"].replace("<body>", `<body><script type="module" src="/src/main.ts"></script>`),
      "src/main.ts": `import "./ShopApp";`,
    });
    const result = await build({ ...viteConfig(root), mode: "production", build: { write: false } });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    const info = JSON.parse(String((outputs.find((o) => o.fileName === "earkeep-resume.json") as { source: string }).source));
    const chunk = outputs.find((o) => o.fileName === info.entry.slice(1)) as { exports: string[] };
    expect(chunk.exports).toContain("wake");
  });

  it("BLD-21: the built page names the runtime entry's file, as a script or as a modulepreload, for the renderer to know it is loaded", async () => {
    const root = writeProject({
      ...files,
      "index.html": files["index.html"].replace("<body>", `<body><script type="module" src="/src/main.ts"></script>`),
      "src/main.ts": `import "./ShopApp";`,
    });
    const result = await build({ ...viteConfig(root), mode: "production", build: { write: false } });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    const info = JSON.parse(String((outputs.find((o) => o.fileName === "earkeep-resume.json") as { source: string }).source));
    const page = String((outputs.find((o) => o.fileName === "index.html") as { source: string }).source);
    expect(page).toMatch(
      new RegExp(`<(script type="module"|link rel="modulepreload")[^>]* (src|href)="${info.entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`),
    );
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
      // Its own modules still need the core ready to define their elements: the core says so when it runs, the entry does not load it.
      expect(code).toContain('typeof f === "function" ? f() : (globalThis[Symbol.for("earkeep.ready")] = true)');
      expect(code).not.toContain("\nready();");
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
    expect(entry.code.length).toBeLessThan(45_000);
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

  it("BLD-20: without a root the entry loads no core until a wake, and a page module's element is still defined", async () => {
    const noRoot = {
      "index.html": `<!doctype html><html><body><div id="app"></div></body></html>`,
      "src/ShopApp.ts": files["src/ShopApp.ts"]
        .replace("@container", "//")
        .replace(/ViewElement<ShopAppViewModel>/, "UIElement<{}>")
        .replace(/\(vm: ShopAppViewModel\)/, "()")
        .replace("ViewElement, html, container", "UIElement, html"),
    };
    const requested = async (extra: Record<string, string>, html = noRoot["index.html"]) => {
      const server = await startDev(writeProject({ ...files, ...noRoot, ...extra, "index.html": html }));
      try {
        const page = await (await chrome()).newPage();
        const urls: string[] = [];
        page.on("request", (r) => urls.push(r.url()));
        page.on("pageerror", (e) => urls.push(`error: ${e.message}`));
        page.on("response", (r) => r.status() >= 400 && urls.push(`error: ${r.status()} ${r.url()}`));
        await page.goto(server.url);
        await page.waitForTimeout(500);
        const text = await page.evaluate(() =>
          (() => {
            const el = document.querySelector("x-price-badge");
            return el?.shadowRoot?.textContent || el?.textContent || null;
          })(),
        );
        await page.close();
        return { urls, text };
      } finally {
        await server.close();
      }
    };
    // Nothing of the page loads an element: the entry alone does not fetch the core.
    const idle = await requested({});
    expect(idle.urls.filter((u) => u.startsWith("error"))).toEqual([]);
    expect(idle.urls.some((u) => u.includes("/@earkeep/resume"))).toBe(true);
    expect(idle.urls.some((u) => /\/internal\.ts/.test(u))).toBe(false);
    // A module of the page defines one: it is defined, without anything asking the entry.
    const defined = await requested(
      {
        "src/main.ts": `import "./ui/PriceBadge.ts"; document.body.insertAdjacentHTML("beforeend", '<x-price-badge amount="3"></x-price-badge>');`,
      },
      noRoot["index.html"].replace("</body>", `<script type="module" src="/src/main.ts"></script></body>`),
    );
    // The same when the page's module runs before the entry: it is in the head, after it.
    const early = await requested(
      {
        "src/main.ts": `import "./ui/PriceBadge.ts"; addEventListener("DOMContentLoaded", () => document.body.insertAdjacentHTML("beforeend", '<x-price-badge amount="3"></x-price-badge>'));`,
      },
      noRoot["index.html"].replace("<body>", `<head><script type="module" src="/src/main.ts"></script></head><body>`),
    );
    expect(early.text).toBe("3");
    expect(defined.urls.filter((u) => u.startsWith("error"))).toEqual([]);
    expect(defined.urls.filter((u) => u.includes("main.ts") || u.includes("PriceBadge"))).not.toEqual([]);
    expect(defined.text).toBe("3");
  });

  it("BLD-20: the root is loaded when its record is stale, and when a script that is not the last child is not its record", () => {
    const code = resumeModule("t", "i", [{ tag: "x-app", file: "/a.ts", services: [] }], ["x-app", "x-footer"]);
    const run = (known: unknown, last: unknown, present = true) => {
      const loaded: string[] = [];
      const root = { lastElementChild: last };
      const globals = { [Symbol.for("earkeep.resume")]: { get: () => known } };
      const body = code.slice(code.indexOf("const undrawn"), code.indexOf("export { wake }"));
      new Function("document", "globalThis", "load", body)(
        { querySelectorAll: () => (present ? [root, root] : []) },
        globals,
        (t: string) => loaded.push(t),
      );
      return [...new Set(loaded)];
    };
    const script = { localName: "script", getAttribute: () => "application/earkeep+json" };
    expect(run(0, script)).toEqual(["x-app", "x-footer"]); // stale: drawn again by its own code
    expect(run({ v: 1 }, null)).toEqual([]); // the bootstrap read it
    expect(run(undefined, script)).toEqual([]); // no bootstrap, its script is the last child
    expect(run(undefined, { localName: "p", getAttribute: () => null })).toEqual(["x-app", "x-footer"]);
    expect(run({ v: 1 }, null, false)).toEqual(["x-app", "x-footer"]); // not in the page: the app appends it
  });

  it("BLD-20: a core import that failed is tried again by the next wake", () => {
    const code = resumeModule("t", "/core.ts", [{ tag: "x-app", file: "/a.ts", services: [] }], []);
    expect(code).toMatch(/core = undefined/);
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
