/** Server rendering in the Vite dev server, of the test app (test/app). */
import { describe, it, expect, afterAll } from "vitest";
import { createServer as createHttpServer, get, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createServer, type Plugin, type ViteDevServer } from "vite";
import earkeep from "@earkeep/framework/vite";
import earkeepSsr, { type SsrPluginOptions } from "../../src/ssr/vite.ts";

const root = fileURLToPath(new URL("app/", import.meta.url));
const closers: (() => unknown)[] = [];
afterAll(async () => {
  for (const close of closers) await close();
});

/** The app's API in the dev server. */
const api: Plugin = {
  name: "items-api",
  configureServer(server) {
    server.middlewares.use("/api/items", (req, res) => {
      const user = /session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "nobody";
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify([{ id: "1", title: `Hello ${user}`, done: false }]));
    });
  },
};

async function dev(
  options?: SsrPluginOptions,
  serverRender = true,
  base = "/",
): Promise<{ server: ViteDevServer; url: string; logs: string[] }> {
  const logs: string[] = [];
  const server = await createServer({
    root,
    configFile: false,
    base,
    logLevel: "silent",
    server: { port: 0, host: "127.0.0.1", hmr: false },
    plugins: [earkeep({ gallery: false, serverRender, external: ["AsyncLateViewModel", "BoundFormViewModel"] }), earkeepSsr(options), api],
  });
  for (const level of ["info", "warn", "error"] as const) server.config.logger[level] = (m: string) => void logs.push(`${level} ${m}`);
  await server.listen();
  closers.push(() => server.close());
  return { server, url: `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`, logs };
}

const html = (url: string, headers: Record<string, string> = {}) => fetch(url, { headers: { accept: "text/html", ...headers } });

describe("the dev server", () => {
  it("renders pages from the app's modules, loaded for the server", async () => {
    const { server, url, logs } = await dev();
    const page = await (await html(`${url}/u/ada`, { cookie: "session=ada" })).text();
    expect(page).toContain("<h1>Items of ada</h1>");
    expect(page).not.toContain("<!--[-->");
    // The tables the plugin generates and the entry it serves: nothing was passed to the renderer (SSR-23).
    const tables = (await server.ssrLoadModule("virtual:earkeep/resume-tables")) as { tables: { v: number } };
    expect(page).toContain(`"v":${tables.tables.v}`);
    expect(page).toContain('import("/@earkeep/resume")');
    expect(page).toContain("Hello ada");
    expect(page).toContain('<template shadowrootmode="open">');
    expect(page).toContain('src="/@vite/client"');
    // Again, with the renderer it made the first time.
    expect(await (await html(`${url}/`, { cookie: "session=grace" })).text()).toContain("Hello grace");
    expect(logs.filter((l) => l.startsWith("info earkeep-ssr:"))).toHaveLength(2);
  }, 30_000);

  it("serves the resume entry under the dev server's base, for the bootstrap and the page's own script alike (SSR-23)", async () => {
    const { url } = await dev(undefined, true, "/app/");
    const page = await (await html(`${url}/app/u/ada`, { cookie: "session=ada" })).text();
    expect(page).toContain('import("/app/@earkeep/resume")');
    expect(page).not.toContain('import("/@earkeep/resume")');
    // The page loads the entry already: the writer adds no second script for it.
    expect(page.match(/<script type="module" src="[^"]*@earkeep\/resume"/g)).toEqual(['<script type="module" src="/app/@earkeep/resume"']);
  }, 30_000);

  it("leaves alone what is not a page", async () => {
    const { url } = await dev();
    expect(await (await fetch(`${url}/api/items`)).json()).toEqual([expect.objectContaining({ title: "Hello nobody" })]);
    // Without an Accept header at all.
    const bare = await new Promise<number>((resolve) => get(`${url}/`, (res) => (res.resume(), resolve(res.statusCode!))));
    expect(bare).toBe(200);
    expect((await html(`${url}/@vite/client`)).headers.get("content-type")).toMatch(/javascript/);
    expect(await (await html(`${url}/`, { "x-earkeep-render": "upstream" })).text()).toContain("<x-items-app></x-items-app>");
    expect((await fetch(`${url}/`, { method: "POST", headers: { accept: "text/html" } })).status).toBeLessThan(600);
    // The dev server's own routes (the gallery's) are left to it: the page it answers is not rendered.
    expect(await (await html(`${url}/__nothing`)).text()).toContain("<x-items-app></x-items-app>");
  }, 30_000);

  it("loads the modules it is told to, and runs its setup", async () => {
    const pages: string[] = [];
    const { url } = await dev({ entry: ["/src/items_app.ts"], setup: (page) => void pages.push(page.url.pathname) });
    expect(await (await html(`${url}/set-up`)).text()).toContain("Items of");
    expect(pages).toEqual(["/set-up"]);
  }, 30_000);

  it("refuses an app built without server rendering (SSR-13)", async () => {
    await expect(dev(undefined, false)).rejects.toThrow(/serverRender: false/);
  });

  it("guesses the configured port in middleware mode, logging what it cannot reach", async () => {
    const logs: string[] = [];
    const vite = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      server: { middlewareMode: true, port: 1, hmr: false },
      plugins: [earkeep({ gallery: false, external: ["AsyncLateViewModel", "BoundFormViewModel"] }), earkeepSsr()],
    });
    vite.config.logger.error = (m: string) => void logs.push(m);
    const http: Server = createHttpServer(vite.middlewares);
    await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
    closers.push(
      () => vite.close(),
      () => new Promise((r) => http.close(r)),
    );
    const { port } = http.address() as AddressInfo;
    expect((await html(`http://127.0.0.1:${port}/`)).status).toBe(502);
    expect(logs).toEqual([expect.stringMatching(/^earkeep-ssr: /)]);
  }, 30_000);
});
