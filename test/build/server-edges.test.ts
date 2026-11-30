/** Edge cases of the server renderer, the render proxy, prerendering and screenshots. */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright-core";
import { createRenderer, linkHeader, Renderer, type RenderResult } from "../../src/server/renderer.ts";
import { createRenderProxy } from "../../src/server/proxy.ts";
import { fileForRoute, prerender } from "../../src/server/prerender.ts";
import { screenshot } from "../../src/server/screenshot.ts";
import { chrome, cleanup, closeChrome, framework, nodeModules, writeFile, writeProject } from "./helpers.ts";

const strip = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "");

async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; url: string }> {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

/** A URL nothing listens on. */
async function closedUrl() {
  const { server, url } = await serve(() => {});
  await new Promise((r) => server.close(r));
  return url;
}

const servers: Server[] = [];
let renderer: Renderer;
let assets: { server: Server; url: string };

beforeAll(async () => {
  renderer = await createRenderer({ browser: "chrome", allowHosts: ["127.0.0.1"] });
  assets = await serve((_req, res) => {
    res.writeHead(200, { "content-type": "text/css" });
    res.end("p { color: red }");
  });
  servers.push(assets.server);
}, 60_000);

afterAll(async () => {
  await renderer?.close();
  for (const s of servers) s.close();
  await closeChrome();
  cleanup();
});

afterEach(() => void vi.restoreAllMocks());

const ok = (extra: Partial<RenderResult> = {}): RenderResult => ({
  ok: true,
  html: "<p>rendered</p>",
  preload: [],
  errors: [],
  warnings: [],
  ...extra,
});

describe("starting Lightpanda", () => {
  it("fails with a message when the executable cannot be started", async () => {
    await expect(createRenderer({ lightpanda: "/nonexistent/lightpanda" })).rejects.toThrow(
      /Could not connect to Lightpanda: Could not start Lightpanda: .*ENOENT/,
    );
  });
});

describe("the renderer", () => {
  // The page's own origin is a host nobody serves; requests go to the upstream.
  const page = "http://app.test/";

  it("wraps a fragment in an html element and puts the hooks first when there is no head", async () => {
    const { server, url } = await serve((_req, res) => res.end(""));
    servers.push(server);
    const fragment = await renderer.render({ url: page, upstream: url, html: "<p>just a fragment</p>" });
    expect(fragment.ok).toBe(true);
    expect(strip(fragment.html)).toContain("<p>just a fragment</p>");
    expect(fragment.html).not.toContain("data-earkeep-render");
    const headless = await renderer.render({ url: page, upstream: url, html: `<html lang="en"><body><p>no head</p></body></html>` });
    expect(headless.ok).toBe(true);
    expect(headless.html).toContain(`<html lang="en">`);
  });

  it("loads from an allowed host on a loopback address, which Chrome's local network checks would block", async () => {
    let hits = 0;
    const cdn = await serve((_req, res) => {
      hits++;
      res.writeHead(200, { "content-type": "text/css" });
      res.end("p { color: rgb(255, 0, 0) }");
    });
    servers.push(cdn.server);
    const html =
      `<html><head><link rel="stylesheet" href="${cdn.url}/style.css"></head><body><p>styled</p>` +
      `<script>dispatchEvent(Object.assign(new Event("pending-task"), { complete: new Promise((r) => addEventListener("load", r)) }));` +
      `addEventListener("load", () => document.body.dataset.color = getComputedStyle(document.querySelector("p")).color)</script></body></html>`;
    const result = await renderer.render({ url: "http://app.example/", upstream: assets.url, html });
    expect(result.ok).toBe(true);
    expect(hits).toBe(1);
    expect(result.html).toContain(`data-color="rgb(255, 0, 0)"`);
  });

  it("blocks hosts that are not allowed", async () => {
    let hits = 0;
    const other = await serve((_req, res) => void (hits++, res.end()));
    servers.push(other.server);
    const strict = await createRenderer({ browser: "chrome" });
    try {
      const result = await strict.render({
        url: "http://app.example/",
        upstream: assets.url,
        html: `<html><head><link rel="stylesheet" href="${other.url}/style.css"></head><body><p>x</p></body></html>`,
      });
      expect(result.ok).toBe(true);
      expect(hits).toBe(0);
    } finally {
      await strict.close();
    }
  });

  it("fails a subrequest the upstream does not answer, and still renders", async () => {
    const result = await renderer.render({
      url: page,
      upstream: await closedUrl(),
      html: `<html><head><script src="/gone.js"></script></head><body><p>still here</p></body></html>`,
    });
    expect(result.ok).toBe(true);
    expect(strip(result.html)).toContain("<p>still here</p>");
  });

  it("reports when the render hooks did not run", async () => {
    const result = await renderer.render({
      url: page,
      upstream: assets.url,
      html: `<html><head></head><body><script>delete window.__earkeepRender</script></body></html>`,
    });
    expect(result).toMatchObject({ ok: false, errors: ["The render hooks did not run"], preload: [] });
  });

  it("returns the original page when the browser fails", async () => {
    const html = "<p>original</p>";
    const slow = await createRenderer({ browser: "chrome", timeout: 1 });
    try {
      const result = await slow.render({ url: page, upstream: assets.url, html });
      expect(result.ok).toBe(false);
      expect(result.html).toBe(html);
      expect(result.errors[0]).toBeTruthy();
    } finally {
      await slow.close();
    }
  });

  it("uses the browser's single context when it cannot create one, as with Lightpanda", async () => {
    const browser = await chrome();
    const context = await browser.newContext();
    const single = {
      newContext: () => Promise.reject(new Error("one context only")),
      contexts: () => [context],
      close: async () => {},
    } as unknown as Browser;
    const r = new Renderer(single, null, {});
    const result = await r.render({ url: page, upstream: assets.url, html: "<html><head></head><body><p>single</p></body></html>" });
    expect(result.ok).toBe(true);
    expect(strip(result.html)).toContain("<p>single</p>");
    await context.close();
  });

  it("has no Link header when nothing was loaded", () => {
    expect(linkHeader([])).toBeNull();
    expect(
      linkHeader([
        { url: "/a.js", as: "script" },
        { url: "/a.js", as: "script" },
        { url: "/b.css", as: "style" },
      ]),
    ).toBe("</a.js>; rel=modulepreload, </b.css>; rel=preload; as=style");
  });
});

describe("the render proxy", () => {
  async function proxyTo(upstream: string, render: Renderer["render"]) {
    const logs: [string, string][] = [];
    const proxy = createRenderProxy({ upstream, renderer: { render } as Renderer, log: (m, level) => void logs.push([level, m]) });
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
    servers.push(proxy);
    return { url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, logs };
  }

  it("answers 502 when the upstream is down", async () => {
    const { url, logs } = await proxyTo(await closedUrl(), async () => ok());
    const response = await fetch(`${url}/page`);
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("Bad gateway");
    expect(logs[0][0]).toBe("error");
    expect(logs[0][1]).toMatch(/^earkeep render: GET \/page failed: /);
  });

  it("passes every Set-Cookie through, and logs the render's warnings", async () => {
    const { server, url: upstream } = await serve((req, res) => {
      res.setHeader("set-cookie", ["a=1", "b=2"]);
      if (req.url === "/api") {
        res.setHeader("content-type", "application/json");
        return res.end("{}");
      }
      res.setHeader("content-type", "text/html");
      res.end("<p>page</p>");
    });
    servers.push(server);
    const { url, logs } = await proxyTo(upstream, async () => ok({ warnings: ["matchMedia() is not available"] }));
    const api = await fetch(`${url}/api`);
    expect(api.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    const page = await fetch(`${url}/`, { headers: { accept: "text/html" } });
    expect(await page.text()).toBe("<p>rendered</p>");
    expect(page.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(logs).toContainEqual(["warn", "earkeep render: /: matchMedia() is not available"]);
  });
});

describe("the render proxy, less common requests", () => {
  async function proxyTo(upstream: string, render: Renderer["render"]) {
    const proxy = createRenderProxy({ upstream, renderer: { render } as Renderer });
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
    servers.push(proxy);
    return `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  }
  /** An HTTP/1.0 request written by hand: no Host header (1.1 would be refused without one), the lines given. */
  function raw(url: string, path: string, lines: string[]) {
    const { hostname, port } = new URL(url);
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const socket = connect(Number(port), hostname, () => socket.write([`GET ${path} HTTP/1.0`, ...lines, "", ""].join("\r\n")));
      let reply = "";
      socket.on("data", (c) => (reply += c));
      socket.on("end", () => {
        const [head, body = ""] = reply.split("\r\n\r\n");
        resolve({ status: Number(head.split(" ")[1]), body });
      });
      socket.on("error", reject);
    });
  }

  it("passes HEAD and POST through, a request without Host, repeated headers, and a reply without a type", async () => {
    const seen: { method: string; host?: string; cookie?: string; body: string }[] = [];
    const { server, url: upstream } = await serve((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({
          method: req.method!,
          host: req.headers["x-forwarded-host"] as string,
          cookie: req.headers["set-cookie"]?.join("|"),
          body,
        });
        if (req.url === "/untyped") return res.end("plain bytes");
        res.setHeader("content-type", "text/html");
        res.end("<p>page</p>");
      });
    });
    servers.push(server);
    const url = await proxyTo(upstream, async () => ok());
    expect((await fetch(`${url}/`, { method: "HEAD" })).status).toBe(200);
    expect(await (await fetch(`${url}/form`, { method: "POST", body: "a=1" })).text()).toBe("<p>page</p>");
    expect(await (await fetch(`${url}/untyped`)).text()).toBe("plain bytes");
    expect(await raw(url, "/untyped", ["Set-Cookie: a=1", "Set-Cookie: b=2"])).toEqual({ status: 200, body: "plain bytes" });
    expect(seen.map((r) => r.method)).toEqual(["HEAD", "POST", "GET", "GET"]);
    expect(seen[1].body).toBe("a=1");
    expect(seen[3]).toMatchObject({ host: new URL(upstream).host, cookie: "a=1, b=2" });
  });

  it("adds the render's preloads to a Link header the upstream sent", async () => {
    const { server, url: upstream } = await serve((_req, res) => {
      res.setHeader("content-type", "text/html");
      res.setHeader("link", "</font.woff2>; rel=preload; as=font");
      res.end("<p>page</p>");
    });
    servers.push(server);
    const url = await proxyTo(upstream, async () => ok({ preload: [{ url: "/app.js", as: "script" }] }));
    const page = await fetch(`${url}/`);
    expect(page.headers.get("link")).toBe("</font.woff2>; rel=preload; as=font, </app.js>; rel=modulepreload");
  });

  it("ends a reply the upstream breaks off after it began", async () => {
    const { server, url: upstream } = await serve((_req, res) => {
      res.setHeader("content-type", "application/octet-stream");
      res.write("part");
      setTimeout(() => res.socket!.destroy(), 20);
    });
    servers.push(server);
    const url = await proxyTo(upstream, async () => ok());
    const reply = await raw(url, "/stream", ["Host: example.test"]).catch((e: Error) => ({ status: 0, body: e.message }));
    expect([200, 0]).toContain(reply.status);
  });
});

describe("prerendering", () => {
  it("maps routes to files", () => {
    expect(fileForRoute("/out", "/")).toBe("/out/index.html");
    expect(fileForRoute("/out", "/about/?x=1")).toBe("/out/about/index.html");
    expect(fileForRoute("/out", "/404.html")).toBe("/out/404.html");
  });

  it("needs a built site without --upstream", async () => {
    const root = writeProject({});
    await expect(prerender({ routes: ["/"], out: join(root, "dist"), renderer })).rejects.toThrow(
      /dist\/index\.html does not exist\. Run vite build first/,
    );
  });

  it("answers 404 for missing assets of the built site, and serves the shell for pages", async () => {
    const root = writeProject({
      "dist/index.html": `<html><head><script src="/missing.js"></script></head><body><p>shell</p></body></html>`,
    });
    const { written, failed } = await prerender({ routes: ["/deep/page"], out: join(root, "dist"), renderer });
    expect(failed).toEqual([]);
    expect(strip(readFileSync(written[0], "utf8"))).toContain("<p>shell</p>");
  });

  it("logs warnings and errors, and skips the routes that failed", async () => {
    const root = writeProject({ "dist/index.html": "<p>shell</p>" });
    const logs: string[] = [];
    const failing = {
      render: async () => ({ ok: false, html: "", preload: [], errors: ["boom"], warnings: ["careful"] }),
    } as unknown as Renderer;
    const { written, failed } = await prerender({
      routes: ["/a"],
      out: join(root, "dist"),
      renderer: failing,
      log: (m) => void logs.push(m),
    });
    expect(written).toEqual([]);
    expect(failed).toEqual(["/a"]);
    expect(logs).toEqual(["/a: careful", "/a: boom"]);
    expect(existsSync(join(root, "dist/a/index.html"))).toBe(false);
  });
});

describe("screenshots", () => {
  it("collects page errors while rendering a story", async () => {
    const root = writeProject({});
    cpSync(join(import.meta.dirname, "../app/src"), join(root, "src"), { recursive: true });
    cpSync(join(import.meta.dirname, "../app/index.html"), join(root, "index.html"));
    symlinkSync(nodeModules, join(root, "node_modules"));
    mkdirSync(join(root, "src/ui"), { recursive: true });
    writeFileSync(
      join(root, "src/ui/Noisy.stories.ts"),
      `
import type { Meta, UIStory } from "@earkeep/framework/gallery";
import { TagChip, type TagChipProps } from "./TagChip";
export default { title: "UI/Noisy", component: TagChip } satisfies Meta<typeof TagChip>;
export const Loud: UIStory<TagChipProps> = { props: { label: "loud" }, play: () => void setTimeout(() => { throw new Error("late failure"); }) };
export const Fails: UIStory<TagChipProps> = {
  props: { label: "fails" },
  play: () => {
    queueMicrotask(() => { throw new Error("thrown on the page"); });
    throw new Error("the story broke");
  },
};
`,
    );
    writeFile(
      root,
      "vite.config.ts",
      `
import { defineConfig } from "vite";
import earkeep from ${JSON.stringify(`${framework}vite/index.ts`)};
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@earkeep\\/framework$/, replacement: ${JSON.stringify(`${framework}index.ts`)} },
      { find: /^@earkeep\\/framework\\/(.*)$/, replacement: ${JSON.stringify(framework)} + "$1.ts" },
    ],
  },
  plugins: [earkeep()],
});`,
    );
    const file = await screenshot({ story: "UI/Noisy/Loud", picks: {}, root });
    expect(readFileSync(file).subarray(1, 4).toString()).toBe("PNG");
    // A story that fails says so, with what was thrown on the page.
    await expect(screenshot({ story: "UI/Noisy/Fails", picks: {}, root })).rejects.toThrow(
      /Could not render UI\/Noisy\/Fails: [\s\S]*thrown on the page/,
    );
  }, 90_000);
});

describe("a renderer whose browser misbehaves", () => {
  /** A page that sends one script request through the renderer's route, and whose every way out fails. */
  function fakeBrowser(opts: { newPage?: () => Promise<unknown> } = {}) {
    const fail = (what: string) => () => Promise.reject(new Error(`${what} failed`));
    let handler: ((route: unknown) => Promise<unknown>) | null = null;
    const route = {
      request: () => ({
        url: () => "http://page.test/app.js",
        isNavigationRequest: () => false,
        frame: () => null,
        resourceType: () => "script",
        method: () => "GET",
        headers: () => ({}),
        postDataBuffer: () => null,
      }),
      abort: fail("abort"),
    };
    const page = {
      route: async (_pattern: string, h: (route: unknown) => Promise<unknown>) => void (handler = h),
      mainFrame: () => ({}),
      goto: async () => {
        await handler!(route);
        await handler!({
          ...route,
          request: () => ({ ...route.request(), url: () => "http://page.test/app.css", resourceType: () => "stylesheet" }),
        });
      },
      evaluate: async () => ({ ok: false, errors: ["did not render"], warnings: [] }),
      close: fail("page close"),
    };
    const context = { newPage: opts.newPage ?? (async () => page), close: fail("context close") };
    return { newContext: async () => context, contexts: () => [context], close: fail("browser close") };
  }
  // The upstream refuses connections, so the script's fetch fails.
  const request = { url: "http://page.test/", upstream: "http://127.0.0.1:9/", html: "<p>as sent</p>" };

  it("answers with the page as it was sent, though the page and its context fail to close", async () => {
    const renderer = new Renderer(fakeBrowser() as never, null, {});
    const result = await renderer.render(request);
    expect(result).toMatchObject({ ok: false, html: "<p>as sent</p>", errors: ["did not render"] });
    await expect(renderer.close()).resolves.toBeUndefined();
  });

  it("keeps rendering one page at a time with a browser process, after a render that failed", async () => {
    let opened = 0;
    const browser = fakeBrowser({
      newPage: () =>
        opened++ === 0
          ? Promise.reject(new Error("no page"))
          : fakeBrowser()
              .newContext()
              .then((c) => (c as { newPage(): Promise<unknown> }).newPage()),
    });
    const renderer = new Renderer(browser as never, { kill: () => true } as never, {});
    await expect(renderer.render(request)).rejects.toThrow("no page");
    await expect(renderer.render(request)).resolves.toMatchObject({ ok: false });
    await renderer.close();
  });
});
