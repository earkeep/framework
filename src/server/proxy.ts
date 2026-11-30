/** `earkeep render`: a reverse proxy that renders HTML pages from any upstream server. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { linkHeader, type Renderer } from "./renderer.ts";

export interface ProxyOptions {
  upstream: string;
  renderer: Renderer;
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

export function createRenderProxy(options: ProxyOptions): Server {
  return createServer((req, res) => {
    handle(req, res, options).catch((e) => {
      options.log?.(`earkeep render: ${req.method} ${req.url} failed: ${(e as Error).message}`, "error");
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
      res.end("Bad gateway");
    });
  });
}

/** Forward a request to the upstream server, and render the response when it is an HTML page. */
export async function handle(req: IncomingMessage, res: ServerResponse, options: ProxyOptions) {
  const upstream = new URL(options.upstream);
  // A request a server is handed always has its URL.
  const url = req.url!;
  const target = new URL(url, upstream);
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined || HOP.has(k)) continue;
    headers[k] = Array.isArray(v) ? v.join(", ") : v;
  }
  const publicHost = req.headers.host ?? upstream.host;
  const proto = (req.headers["x-forwarded-proto"] as string | undefined) ?? "http";
  headers["x-forwarded-host"] ??= publicHost;
  headers["x-forwarded-proto"] ??= proto;
  // Ask for an uncompressed page: it is read and rewritten.
  headers["accept-encoding"] = "identity";
  // Lets an upstream that renders pages itself (the Vite dev server with ssr: true) tell us apart.
  headers["x-earkeep-render"] = "upstream";

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const response = await fetch(target, {
    method: req.method,
    headers,
    body: hasBody ? (req as unknown as ReadableStream) : undefined,
    redirect: "manual",
    ...(hasBody ? { duplex: "half" } : {}),
  } as RequestInit);

  const out: Record<string, string | string[]> = {};
  response.headers.forEach((v, k) => {
    if (!HOP.has(k) && k !== "set-cookie") out[k] = v;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) out["set-cookie"] = cookies;

  const isPage =
    req.method === "GET" &&
    response.status === 200 &&
    (response.headers.get("content-type") ?? "").includes("text/html") &&
    req.headers["x-earkeep-render"] === undefined;
  if (!isPage) {
    res.writeHead(response.status, out);
    if (response.body && req.method !== "HEAD") {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
    }
    res.end();
    return;
  }

  const html = await response.text();
  const started = performance.now();
  const result = await options.renderer.render({
    url: `${proto}://${publicHost}${url}`,
    upstream: upstream.origin,
    html,
    headers: headers,
  });
  for (const w of result.warnings) options.log?.(`earkeep render: ${req.url}: ${w}`, "warn");
  if (!result.ok) {
    for (const e of result.errors) options.log?.(`earkeep render: ${req.url}: ${e}\nSending the page unrendered.`, "error");
  } else {
    options.log?.(`earkeep render: ${req.url} in ${Math.round(performance.now() - started)} ms`, "info");
    const link = linkHeader(result.preload);
    if (link) out["link"] = out["link"] ? `${out["link"]}, ${link}` : link;
  }
  out["content-type"] = "text/html; charset=utf-8";
  res.writeHead(200, out);
  res.end(result.html);
}
