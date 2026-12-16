/** What needs Node's (or Bun's) own modules: serving a fetch handler over node:http, and prerendering to files. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { Readable } from "node:stream";
import { upstreamFetcher, type Renderer, type ResumeBuild } from "./render.ts";
import { RESUME_FILE } from "../server_protocol.ts";

/** The client build's tables and runtime entry, from the `earkeep-resume.json` at the root of its folder. */
export function readResumeBuild(clientDir: string): ResumeBuild {
  const file = join(resolve(clientDir), RESUME_FILE);
  if (!existsSync(file))
    throw new Error(`${file} does not exist. Run vite build for the client first (the app must have server rendering on).`);
  return JSON.parse(readFileSync(file, "utf8")) as ResumeBuild;
}

/** A fetch handler as a node:http request listener. */
export function toNodeListener(handler: (request: Request) => Promise<Response>, onError?: (error: unknown) => void) {
  return (req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(", ") : v!);
      const proto = (req.headers["x-forwarded-proto"] as string | undefined) ?? "http";
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      // A request a server is handed always has its URL and method.
      const request = new Request(`${proto}://${req.headers.host ?? "localhost"}${req.url!}`, {
        method: req.method!,
        headers,
        body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
        ...(hasBody ? { duplex: "half" } : {}),
      } as RequestInit);
      const response = await handler(request);
      const out: Record<string, string | string[]> = {};
      response.headers.forEach((v, k) => {
        if (k !== "set-cookie") out[k] = v;
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) out["set-cookie"] = cookies;
      res.writeHead(response.status, out);
      if (response.body) for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
      res.end();
    })().catch((error: unknown) => {
      onError?.(error);
      // A reply already begun can only be cut off, so the client sees it is incomplete.
      if (res.headersSent) return void res.destroy();
      res.writeHead(502, { "content-type": "text/plain" });
      res.end("Bad gateway");
    });
  };
}

/** Serve a fetch handler over HTTP. */
export function serve(handler: (request: Request) => Promise<Response>, onError?: (error: unknown) => void): Server {
  return createServer(toNodeListener(handler, onError));
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
};

/** Serve a built site. Pages that are not files get the original index.html, like a single-page app host. */
function serveStatic(root: string, shell: string): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url!, "http://x").pathname);
    const file = normalize(join(root, path));
    if (file.startsWith(root) && existsSync(file) && statSync(file).isFile()) {
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
      return;
    }
    if (extname(path) && extname(path) !== ".html") {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "content-type": TYPES[".html"] });
    res.end(shell);
  });
  return new Promise((r) =>
    server.listen(0, "127.0.0.1", () => r({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })),
  );
}

/** The file a route is written to: "/" → index.html, "/about" → about/index.html. */
export function fileForRoute(out: string, route: string): string {
  const path = route.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "");
  if (!path) return join(out, "index.html");
  if (path.endsWith(".html")) return join(out, path);
  return join(out, path, "index.html");
}

export interface PrerenderOptions {
  routes: string[];
  /** The built site, and where the pages are written. */
  out: string;
  renderer: Renderer;
  /** Render from this server instead of serving `out`. */
  upstream?: string;
  log?: (message: string) => void;
}

/** Render routes at build time into HTML files for static hosting. */
export async function prerender(options: PrerenderOptions): Promise<{ written: string[]; failed: string[] }> {
  const out = resolve(options.out);
  let upstream = options.upstream;
  let server: Server | null = null;
  if (!upstream) {
    const index = join(out, "index.html");
    if (!existsSync(index)) throw new Error(`${index} does not exist. Run vite build first, or pass --upstream.`);
    const started = await serveStatic(out, readFileSync(index, "utf8"));
    server = started.server;
    upstream = started.url;
  }
  const fetcher = upstreamFetcher(upstream);
  const written: string[] = [];
  const failed: string[] = [];
  try {
    for (const route of options.routes) {
      const url = new URL(route, upstream);
      const html = await (await fetch(url, { headers: { accept: "text/html", "x-earkeep-render": "upstream" } })).text();
      const result = await options.renderer.render({ url: url.href, html, fetch: fetcher });
      for (const w of result.warnings) options.log?.(`${route}: ${w}`);
      if (!result.ok) {
        for (const e of result.errors) options.log?.(`${route}: ${e}`);
        failed.push(route);
        continue;
      }
      const file = fileForRoute(out, route);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, result.html);
      written.push(file);
      options.log?.(`${route} → ${file}`);
    }
  } finally {
    server?.close();
  }
  return { written, failed };
}
