/**
 * A fetch handler, `(request) => response`, the shape Node (through `serve` in ./node.ts), Bun (`Bun.serve`) and
 * Cloudflare Workers (`export default { fetch }`) all take: it forwards each request to the upstream, and renders
 * the response when it is an HTML page.
 */
import { linkHeader, upstreamFetcher, type Fetcher, type Renderer } from "./render.ts";

export interface HandlerOptions {
  renderer: Renderer;
  /** Where pages and the page's own requests come from: an origin ("http://localhost:3000"), or a fetcher (a
   * service binding, the Workers assets binding's `fetch`, the app's own handler). */
  upstream: string | Fetcher;
  log?: (message: string, level: "info" | "warn" | "error") => void;
}

const HOP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "proxy-connection",
  "te",
  "trailer",
  "host",
  "content-length",
  "content-encoding",
]);

export function createHandler(options: HandlerOptions): (request: Request) => Promise<Response> {
  const fetcher = typeof options.upstream === "string" ? upstreamFetcher(options.upstream) : options.upstream;
  const log = options.log ?? (() => {});
  return async (request) => {
    const url = new URL(request.url);
    const headers = new Headers();
    request.headers.forEach((v, k) => {
      if (!HOP.has(k)) headers.set(k, v);
    });
    headers.set("x-forwarded-host", request.headers.get("x-forwarded-host") ?? url.host);
    headers.set("x-forwarded-proto", request.headers.get("x-forwarded-proto") ?? url.protocol.slice(0, -1));
    // An uncompressed page: it is read and rewritten.
    headers.set("accept-encoding", "identity");
    // Lets an upstream that renders pages itself tell this request apart.
    headers.set("x-earkeep-render", "upstream");
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const response = await fetcher(
      new Request(url, {
        method: request.method,
        headers,
        body: hasBody ? request.body : undefined,
        redirect: "manual",
        ...(hasBody ? { duplex: "half" } : {}),
      } as RequestInit),
    );

    const out = new Headers();
    response.headers.forEach((v, k) => {
      if (!HOP.has(k) && k !== "set-cookie") out.set(k, v);
    });
    for (const cookie of response.headers.getSetCookie()) out.append("set-cookie", cookie);

    const isPage =
      request.method === "GET" &&
      response.status === 200 &&
      (response.headers.get("content-type") ?? "").includes("text/html") &&
      !request.headers.has("x-earkeep-render");
    if (!isPage) return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers: out });

    const html = await response.text();
    const started = performance.now();
    const result = await options.renderer.render({ url: request.url, html, headers: request.headers, fetch: fetcher });
    const path = url.pathname + url.search;
    for (const w of result.warnings) log(`earkeep-ssr: ${path}: ${w}`, "warn");
    if (!result.ok) {
      for (const e of result.errors) log(`earkeep-ssr: ${path}: ${e}\nSending the page unrendered.`, "error");
    } else {
      log(`earkeep-ssr: ${path} in ${Math.round(performance.now() - started)} ms`, "info");
      const link = linkHeader(result.preload);
      if (link) out.append("link", link);
    }
    out.set("content-type", "text/html; charset=utf-8");
    // A page cut into chunks is sent a chunk at a time: the browser parses (and wakes) the first while the next is in flight.
    if (result.ok && result.chunks) {
      const encoder = new TextEncoder();
      const chunks = result.chunks;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!chunks.length) return controller.close();
            controller.enqueue(encoder.encode(chunks.shift()));
          },
        }),
        { status: 200, headers: out },
      );
    }
    return new Response(result.html, { status: 200, headers: out });
  };
}
