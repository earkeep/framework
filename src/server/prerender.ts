/** `earkeep prerender`: render routes at build time into HTML files for static hosting. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import type { Renderer } from "./renderer.ts";

export interface PrerenderOptions {
  routes: string[];
  /** The built site, and where the pages are written. Default "dist". */
  out: string;
  renderer: Renderer;
  /** Render from this server instead of serving `out`. */
  upstream?: string;
  log?: (message: string) => void;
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
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      r({ server, url: `http://127.0.0.1:${(address as AddressInfo).port}` });
    }),
  );
}

/** The file a route is written to: "/" → index.html, "/about" → about/index.html. */
export function fileForRoute(out: string, route: string): string {
  const path = route.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "");
  if (!path) return join(out, "index.html");
  if (path.endsWith(".html")) return join(out, path);
  return join(out, path, "index.html");
}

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
  const written: string[] = [];
  const failed: string[] = [];
  try {
    for (const route of options.routes) {
      const url = new URL(route, upstream);
      const response = await fetch(url, { headers: { accept: "text/html" } });
      const html = await response.text();
      const result = await options.renderer.render({ url: url.href, upstream, html });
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
