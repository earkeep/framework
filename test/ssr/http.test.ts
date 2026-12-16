/** The fetch handler in front of an upstream, served over node:http, and prerendering. */
import { describe, it, expect, afterAll, vi } from "vitest";
import { connect } from "node:net";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHandler } from "../../src/ssr/handler.ts";
import { createRenderer } from "../../src/ssr/render.ts";
import { build } from "./build.ts";
import { fileForRoute, prerender, serve, toNodeListener } from "../../src/ssr/node.ts";
import { customElements } from "../../src/ssr/install.ts";
import { HTMLElement } from "../../src/ssr/dom/nodes.ts";

customElements.define(
  "x-greeting",
  class extends HTMLElement {
    connectedCallback() {
      if (location.pathname === "/broken") throw new Error("broken page");
      this.textContent = `hello ${document.cookie || "nobody"} at ${location.pathname}`;
    }
  },
);

const PAGE = `<!doctype html><html><head><script type="module" src="/app.js"></script></head><body><x-greeting></x-greeting></body></html>`;
const servers: Server[] = [];
const dirs: string[] = [];
afterAll(() => {
  for (const s of servers) s.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The app's own server: pages, an API, and a few odd replies. */
function upstream(handler?: (req: IncomingMessage, res: ServerResponse) => boolean) {
  return listen(
    createServer((req, res) => {
      if (handler?.(req, res)) return;
      if (req.url === "/api") {
        res.writeHead(200, { "content-type": "application/json", "set-cookie": ["a=1", "b=2"] });
        res.end(
          JSON.stringify({ method: req.method, forwarded: req.headers["x-forwarded-host"], render: req.headers["x-earkeep-render"] }),
        );
        return;
      }
      if (req.method === "POST") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => res.end(`posted ${body}`));
        return;
      }
      res.writeHead(200, { "content-type": "text/html", link: "</font.woff2>; rel=preload; as=font" });
      res.end(PAGE);
    }),
  );
}

describe("the handler", () => {
  it("renders pages from the upstream, with Link headers, and passes the rest through (SSR-1)", async () => {
    const origin = await upstream();
    const logs: string[] = [];
    const handle = createHandler({
      renderer: createRenderer({ build }),
      upstream: origin,
      log: (m, level) => void logs.push(`${level} ${m}`),
    });
    const page = await handle(new Request("https://public.test/hi", { headers: { cookie: "session=ada", "accept-encoding": "gzip" } }));
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("link")).toBe("</font.woff2>; rel=preload; as=font, </app.js>; rel=modulepreload");
    expect(await page.text()).toContain("<x-greeting>hello session=ada at /hi</x-greeting>");
    expect(logs).toEqual([expect.stringMatching(/^info earkeep-ssr: \/hi in \d+ ms$/)]);

    const api = await handle(new Request("https://public.test/api", { headers: { "x-forwarded-host": "outer.test" } }));
    expect(api.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(await api.json()).toEqual({ method: "GET", forwarded: "outer.test", render: "upstream" });
    const head = await handle(new Request("https://public.test/api", { method: "HEAD" }));
    expect([head.status, await head.text()]).toEqual([200, ""]);
    const posted = await handle(new Request("https://public.test/form", { method: "POST", body: "x=1" }));
    expect(await posted.text()).toBe("posted x=1");
    // A request the render itself made: never rendered again.
    const inner = await handle(new Request("https://public.test/", { headers: { "x-earkeep-render": "subrequest" } }));
    expect(await inner.text()).toBe(PAGE);
    // A reply without a type is not a page.
    const untyped = createHandler({ renderer: createRenderer({ build }), upstream: async () => new Response(null) });
    expect(await (await untyped(new Request("https://public.test/"))).text()).toBe("");
  });

  it("sends a page that failed to render as it came, logging why (SSR-3, SSR-20)", async () => {
    const logs: string[] = [];
    const handle = createHandler({
      renderer: createRenderer({ build }),
      upstream: async () => new Response(PAGE, { headers: { "content-type": "text/html" } }),
      log: (m, level) => void logs.push(`${level} ${m}`),
    });
    const page = await handle(new Request("https://public.test/broken"));
    expect(await page.text()).toBe(PAGE);
    expect(page.headers.get("link")).toBeNull();
    expect(logs.join("\n")).toMatch(
      /^error earkeep-ssr: \/broken: broken page in html > body > x-greeting[\s\S]*Sending the page unrendered\.$/,
    );
  });

  it("logs nothing unless told where, and warns about stand-ins", async () => {
    customElements.define(
      "x-measures",
      class extends HTMLElement {
        connectedCallback() {
          matchMedia("(x)");
        }
      },
    );
    const quiet = createHandler({
      renderer: createRenderer({ build }),
      upstream: async () => new Response("<x-measures></x-measures>", { headers: { "content-type": "text/html" } }),
    });
    expect((await quiet(new Request("https://public.test/"))).status).toBe(200);
    const logs: string[] = [];
    const loud = createHandler({
      renderer: createRenderer({ build }),
      upstream: async () => new Response("<x-measures></x-measures>", { headers: { "content-type": "text/html" } }),
      log: (m, level) => void logs.push(level),
    });
    await loud(new Request("https://public.test/"));
    expect(logs).toEqual(["warn", "info"]);
  });
});

describe("serving over node:http", () => {
  it("turns requests into fetch requests and responses back", async () => {
    const handled: Request[] = [];
    const url = await listen(
      serve(async (request) => {
        handled.push(request);
        if (request.method === "POST") return new Response(`echo ${await request.text()}`, { status: 201 });
        const headers = new Headers({ "x-one": "1" });
        headers.append("set-cookie", "a=1");
        headers.append("set-cookie", "b=2");
        return new Response(request.method === "HEAD" ? null : "body", { headers });
      }),
    );
    const got = await fetch(`${url}/path?q=1`, { headers: { "x-forwarded-proto": "https" } });
    expect([got.headers.get("x-one"), got.headers.getSetCookie(), await got.text()]).toEqual(["1", ["a=1", "b=2"], "body"]);
    expect(handled[0].url).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/path\?q=1$/);
    const posted = await fetch(url, { method: "POST", body: "data" });
    expect([posted.status, await posted.text()]).toEqual([201, "echo data"]);
    expect((await fetch(url, { method: "HEAD" })).status).toBe(200);
    // HTTP/1.0 without a Host header, and a header sent twice that Node keeps as a list.
    const raw = await new Promise<string>((resolve) => {
      const { hostname, port } = new URL(url);
      const socket = connect(Number(port), hostname, () => socket.write("GET / HTTP/1.0\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\n\r\n"));
      let text = "";
      socket.on("data", (c) => (text += c));
      socket.on("end", () => resolve(text));
    });
    expect(raw.endsWith("\r\n\r\nbody")).toBe(true);
    expect(handled.at(-1)!.url).toBe("http://localhost/");
    expect(handled.at(-1)!.headers.get("set-cookie")).toBe("a=1, b=2");
  });

  it("answers 502 when the handler fails, and ends a reply that broke off", async () => {
    const errors: unknown[] = [];
    const url = await listen(
      createServer(
        toNodeListener(
          async (request) => {
            if (new URL(request.url).pathname === "/fail") throw new Error("handler failed");
            const body = new ReadableStream({
              start(c) {
                c.enqueue(new TextEncoder().encode("part"));
                setTimeout(() => c.error(new Error("stream broke")), 20);
              },
            });
            return new Response(body);
          },
          (e) => errors.push(e),
        ),
      ),
    );
    const failed = await fetch(`${url}/fail`);
    expect([failed.status, await failed.text()]).toEqual([502, "Bad gateway"]);
    const broken = await fetch(`${url}/broken`)
      .then((r) => r.text())
      .catch(() => "");
    // Begun, so it is cut off: the client sees it broke.
    expect(broken).toBe("");
    // Without a place to report: still a 502.
    const silent = await listen(
      serve(async () => {
        throw new Error("silent");
      }),
    );
    expect((await fetch(silent)).status).toBe(502);
    expect(errors.map((e) => (e as Error).message)).toEqual(["handler failed", "stream broke"]);
  });
});

describe("prerendering", () => {
  it("maps routes to files", () => {
    expect(fileForRoute("out", "/")).toBe(join("out", "index.html"));
    expect(fileForRoute("out", "/about/?x#y")).toBe(join("out", "about", "index.html"));
    expect(fileForRoute("out", "/page.html")).toBe(join("out", "page.html"));
  });

  it("renders routes of a built site into files, serving it itself", async () => {
    const out = mkdtempSync(join(tmpdir(), "earkeep-ssr-"));
    dirs.push(out);
    writeFileSync(join(out, "index.html"), "<x-greeting></x-greeting>");
    mkdirSync(join(out, "assets"));
    writeFileSync(join(out, "assets", "a.css"), "a{}");
    writeFileSync(join(out, "data.bin"), "bin");
    const logs: string[] = [];
    const { written, failed } = await prerender({
      routes: ["/", "/about", "/broken"],
      out,
      renderer: createRenderer({ build }),
      log: (m) => void logs.push(m),
    });
    expect(written).toEqual([join(out, "index.html"), join(out, "about", "index.html")]);
    expect(failed).toEqual(["/broken"]);
    expect(readFileSync(join(out, "about", "index.html"), "utf8")).toContain("hello nobody at /about");
    expect(logs.join("\n")).toContain("/broken: broken page");
  });

  it("serves the site's files while rendering, and answers 404 for missing ones", async () => {
    const out = mkdtempSync(join(tmpdir(), "earkeep-ssr-"));
    dirs.push(out);
    writeFileSync(join(out, "index.html"), "<x-loads></x-loads>");
    writeFileSync(join(out, "style.css"), "p{}");
    writeFileSync(join(out, "blob.xyz"), "?");
    const seen: string[] = [];
    customElements.define(
      "x-loads",
      class extends HTMLElement {
        connectedCallback() {
          matchMedia("(x)");
          for (const path of ["/style.css", "/blob.xyz", "/missing.js", "/a-page"])
            void fetch(path).then(async (r) => seen.push(`${path} ${r.status} ${r.headers.get("content-type")}`));
        }
      },
    );
    const warn = vi.fn();
    await prerender({ routes: ["/"], out, renderer: createRenderer({ build }), log: warn });
    expect(seen.sort()).toEqual([
      "/a-page 200 text/html; charset=utf-8",
      "/blob.xyz 200 application/octet-stream",
      "/missing.js 404 text/plain",
      "/style.css 200 text/css",
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\/: matchMedia\(\) is not available/));
  });

  it("renders from an upstream, and needs a built site without one", async () => {
    const origin = await upstream();
    const out = mkdtempSync(join(tmpdir(), "earkeep-ssr-"));
    dirs.push(out);
    const { written } = await prerender({ routes: ["/from-upstream"], out, renderer: createRenderer({ build }), upstream: origin });
    expect(readFileSync(written[0], "utf8")).toContain("at /from-upstream");
    await expect(prerender({ routes: ["/"], out: join(out, "nothing"), renderer: createRenderer({ build }) })).rejects.toThrow(
      /index.html does not exist/,
    );
  });
});
