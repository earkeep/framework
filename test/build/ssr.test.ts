import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer, type AddressInfo } from "node:net";
import { build, preview, type PreviewServer } from "vite";
import earkeep from "../../src/vite/index.ts";
import { createRenderer, type Renderer } from "../../src/server/renderer.ts";
import { createRenderProxy } from "../../src/server/proxy.ts";
import { prerender } from "../../src/server/prerender.ts";
import { main } from "../../src/cli.ts";
import { chrome, cleanup, closeChrome, startDev, viteConfig, writeProject } from "./helpers.ts";
import { files, itemsApi, type Hits } from "./ssr-app.ts";

const hits: Hits = { server: 0, browser: 0, cookies: [] };
let root: string;
let upstream: PreviewServer;
let upstreamUrl: string;
let renderer: Renderer;
let proxyUrl: string;
const logs: string[] = [];
let closeProxy: () => void;

const strip = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "");

beforeAll(async () => {
  root = writeProject(files);
  const config = viteConfig(root, {}, { plugins: [earkeep(), itemsApi(hits)] });
  await build({ ...config, build: { outDir: "dist", emptyOutDir: true } });
  upstream = await preview({ ...config, preview: { port: 0, host: "127.0.0.1" } });
  upstreamUrl = upstream.resolvedUrls!.local[0].replace(/\/$/, "");
  renderer = await createRenderer({ browser: "chrome" });
  const proxy = createRenderProxy({ upstream: upstreamUrl, renderer, log: (m) => logs.push(m) });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  closeProxy = () => proxy.close();
}, 60_000);

afterAll(async () => {
  closeProxy?.();
  await renderer?.close();
  await new Promise((r) => upstream?.httpServer.close(r));
  await closeChrome();
  cleanup();
});

const page = (path = "/", headers: Record<string, string> = {}) =>
  fetch(proxyUrl + path, { headers: { accept: "text/html", cookie: "session=ada", ...headers } });

describe("earkeep render", () => {
  it("returns the rendered DOM of an HTML page", async () => {
    const response = await page();
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toMatch(/^<!DOCTYPE html><html lang="en">/);
    expect(strip(html)).toContain("<h1>Items</h1>");
    expect(strip(html)).toContain('<li class="done"><button>Second</button></li>');
    expect(html).not.toContain("Loading…");
  });

  it("forwards the visitor's cookies to the page's own requests", async () => {
    const html = await (await page("/", { cookie: "session=grace" })).text();
    expect(strip(html)).toContain("Hello grace");
    expect(hits.cookies).toContain("session=grace");
  });

  it("does not mark the result as a server render or leave the renderer's script in it", async () => {
    const html = await (await page()).text();
    expect(html).not.toContain("data-earkeep-render");
    expect(html).not.toContain("data-earkeep-renderer");
  });

  it("writes Snapshot state into the page", async () => {
    const html = await (await page()).text();
    const json = /<script type="application\/json" id="earkeep-state">(.*?)<\/script>/.exec(html)?.[1];
    expect(JSON.parse(json!)).toEqual({
      ItemsModel: expect.objectContaining({ items: expect.arrayContaining([expect.objectContaining({ title: "Hello ada" })]) }),
    });
  });

  it("serializes shadow roots as declarative shadow DOM with their styles", async () => {
    const html = await (await page()).text();
    expect(html).toMatch(
      /<x-pill label="rendered on the server"><template shadowrootmode="open"><style data-earkeep-style>span \{ color: rgb\(0, 128, 0\); \}<\/style><!--\[-->.*<span>.*rendered on the server.*<\/span>.*<\/template><\/x-pill>/s,
    );
  });

  it("blocks requests to other hosts", async () => {
    const html = await (await page()).text();
    expect(strip(html)).toContain("rendered on the server");
    expect(strip(html)).not.toContain("reached another host");
  });

  it("sends Link preload headers for the scripts the page loaded", async () => {
    const link = (await page()).headers.get("link");
    expect(link).toMatch(/<\/assets\/[^>]+\.js>; rel=modulepreload/);
  });

  it("passes other responses through unchanged", async () => {
    const response = await fetch(`${proxyUrl}/api/items`, { headers: { cookie: "session=bob" } });
    expect(response.headers.get("content-type")).toBe("application/json");
    expect((await response.json())[0].title).toBe("Hello bob");
  });

  it("sends the page unrendered and logs the error with the element path when the render fails", async () => {
    const html = await (await page("/broken")).text();
    expect(html).toContain("<x-items-app></x-items-app>");
    expect(html).not.toContain("<h1>");
    expect(logs.join("\n")).toMatch(/\/broken: .*The items service is down in html > body > x-items-app[\s\S]*unrendered/);
  });
});

describe("in the browser", () => {
  it("hydrates the rendered page without fetching again or mismatches, and stays interactive", async () => {
    const tab = await (await chrome()).newPage();
    const warnings: string[] = [];
    tab.on("console", (m) => warnings.push(m.text()));
    await tab.context().addCookies([{ name: "session", value: "ada", url: proxyUrl }]);
    // Mark the server-rendered nodes before any script runs, to see they are kept.
    await tab.addInitScript(() => {
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") document.querySelector("h1")?.setAttribute("data-from-server", "");
      });
    });
    const before = hits.browser;
    await tab.goto(proxyUrl);
    await tab.waitForFunction(() => customElements.get("x-items-app"));
    await tab.waitForTimeout(100);
    expect(await tab.locator("h1[data-from-server]").count()).toBe(1);
    expect(hits.browser).toBe(before);
    expect(warnings.filter((w) => /hydration mismatch/i.test(w))).toEqual([]);
    expect(await tab.locator("x-pill").evaluate((el) => getComputedStyle(el.shadowRoot!.querySelector("span")!).color)).toBe(
      "rgb(0, 128, 0)",
    );
    expect(await tab.locator("x-pill").evaluate((el) => el.shadowRoot!.querySelectorAll("style").length)).toBe(0);
    await tab.click("text=Hello ada");
    await tab.waitForSelector("li.done >> text=Hello ada");
    await tab.close();
  });
});

describe("earkeep prerender", () => {
  it("renders routes of a built site into HTML files, serving the files itself", async () => {
    const { written, failed } = await prerender({ routes: ["/", "/about"], out: join(root, "dist"), upstream: undefined, renderer });
    expect(failed).toEqual([]);
    expect(written).toEqual([join(root, "dist/index.html"), join(root, "dist/about/index.html")]);
    expect(strip(readFileSync(join(root, "dist/about/index.html"), "utf8"))).toContain("Hello static");
  });

  it("runs from the command line", async () => {
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((m: string) => void errors.push(m));
    try {
      expect(
        await main([
          "prerender",
          "/cli",
          "--out",
          join(root, "dist"),
          "--upstream",
          upstreamUrl,
          "--browser",
          "chrome",
          "--timeout",
          "10000",
        ]),
      ).toBe(0);
    } finally {
      vi.restoreAllMocks();
    }
    expect(errors.join("\n")).toContain("/cli →");
    expect(strip(readFileSync(join(root, "dist/cli/index.html"), "utf8"))).toContain("Hello nobody");
  });
});

describe("earkeep render from the command line", () => {
  it("listens, renders through the proxy, and stops on SIGINT", async () => {
    const port = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as AddressInfo;
        probe.close(() => resolve(port));
      });
    });
    const handlers = new Map<string, () => void>();
    vi.spyOn(process, "once").mockImplementation(
      ((event: string, handler: () => void) => (handlers.set(event, handler), process)) as never,
    );
    const exited = new Promise<void>((resolve) => vi.spyOn(process, "exit").mockImplementation((() => resolve()) as never));
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      void main(["render", "--upstream", upstreamUrl, "--listen", `127.0.0.1:${port}`, "--browser", "chrome"]);
      let html = "";
      for (let i = 0; i < 100 && !html; i++) {
        html = await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: "text/html" } }).then(
          (r) => r.text(),
          () => "",
        );
        if (!html) await new Promise((r) => setTimeout(r, 50));
      }
      expect(strip(html)).toContain("<h1>Items</h1>");
      expect([...handlers.keys()].sort()).toEqual(["SIGINT", "SIGTERM"]);
      handlers.get("SIGINT")!();
      await exited;
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("the dev server with ssr: true", () => {
  it("renders pages, so hydration runs while you work", async () => {
    const dev = await startDev(root, {}, { plugins: [earkeep({ ssr: { browser: "chrome" } }), itemsApi(hits)] });
    try {
      const html = await (await fetch(dev.url, { headers: { accept: "text/html" } })).text();
      expect(strip(html)).toContain("<h1>Items</h1>");
      expect(html).toContain("/@vite/client");
      const tab = await (await chrome()).newPage();
      const warnings: string[] = [];
      tab.on("console", (m) => warnings.push(m.text()));
      await tab.goto(dev.url);
      await tab.waitForFunction(() => customElements.get("x-items-app"));
      await tab.waitForTimeout(200);
      expect(warnings.filter((w) => /hydration mismatch/i.test(w))).toEqual([]);
      await tab.close();
    } finally {
      await dev.close();
    }
  });
});

const hasLightpanda = (() => {
  try {
    return execFileSync("lightpanda", ["version"], { stdio: "pipe" }) && true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasLightpanda)("rendering with Lightpanda", () => {
  it("renders the same page, shadow roots and state included", async () => {
    const lightpanda = await createRenderer({ browser: "lightpanda" });
    try {
      const html = await (await fetch(upstreamUrl, { headers: { accept: "text/html" } })).text();
      const result = await lightpanda.render({ url: `${upstreamUrl}/`, upstream: upstreamUrl, html, headers: { cookie: "session=lin" } });
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      expect(strip(result.html)).toContain("Hello lin");
      expect(result.html).toContain('<template shadowrootmode="open">');
      expect(result.html).toContain('id="earkeep-state"');
    } finally {
      await lightpanda.close();
    }
  }, 30_000);
});

describe.skipIf(!hasLightpanda)("APIs Lightpanda lacks", () => {
  it("get stand-ins that deny, and a warning naming the API", async () => {
    const lightpanda = await createRenderer({ browser: "lightpanda" });
    try {
      const html = `<!doctype html><html><head></head><body><p id="out"></p><script>
        navigator.clipboard.writeText("x").catch((e) => {
          navigator.geolocation.getCurrentPosition(() => {}, (g) => {
            document.getElementById("out").textContent = [e.name, g.code, Notification.permission].join(" ");
          });
        });
      </script></body></html>`;
      const result = await lightpanda.render({ url: "http://site.test/", upstream: upstreamUrl, html });
      expect(result.errors).toEqual([]);
      expect(result.html).toContain('<p id="out">NotAllowedError 1 denied</p>');
      expect(result.warnings.join("\n")).toMatch(/navigator\.clipboard is not available in the server render/);
      expect(result.warnings.join("\n")).toMatch(/Notification is not available/);
    } finally {
      await lightpanda.close();
    }
  }, 30_000);
});
