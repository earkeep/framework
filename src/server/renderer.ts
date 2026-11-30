/**
 * Renders pages in a headless browser (Lightpanda or Chrome) and returns the DOM they end up with.
 * Used by `earkeep render`, `earkeep prerender` and the Vite dev server with `ssr: true`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { chromium, type Browser, type BrowserContext, type Route } from "playwright-core";
import { installRenderHooks, renderOutcome, serializeDocument, type PageOutcome } from "./page.ts";

export type BrowserName = "lightpanda" | "chrome";

export interface RendererOptions {
  /** Default "lightpanda". */
  browser?: BrowserName;
  /** Path of the Lightpanda executable, default "lightpanda" on the PATH. */
  lightpanda?: string;
  /** Hosts other than the page's own that the page may request during the render. */
  allowHosts?: string[];
  /** Give up on a page after this long, default 10 s. */
  timeout?: number;
  /** Elements to leave out of the result, as CSS selectors. */
  strip?: string[];
}

export interface RenderRequest {
  /** The public URL of the page, as the visitor asked for it. */
  url: string;
  /** Where the page and its requests are fetched from, e.g. "http://localhost:3000". */
  upstream: string;
  /** The page as the upstream server returned it. */
  html: string;
  /** Headers of the original request, forwarded with the page's own requests (cookies, language). */
  headers?: Record<string, string>;
}

export interface RenderResult extends PageOutcome {
  /** The rendered page, or the original page when the render failed. */
  html: string;
  /** Same-origin scripts and styles the page loaded, for `Link: preload` headers. */
  preload: { url: string; as: "script" | "style" }[];
}

const FORWARDED = ["cookie", "authorization", "accept-language", "user-agent"];
/**
 * Chrome's local network access checks would block every request from the rendered page to an allowed host
 * on a loopback or private address (an internal API, assets on the same machine), since the page it renders
 * counts as public. The renderer's own allow list decides which hosts a page may reach, so they are off.
 */
const CHROME_NETWORK_FLAGS =
  "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults";
const DROPPED_RESPONSE_HEADERS = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"]);

export async function createRenderer(options: RendererOptions = {}): Promise<Renderer> {
  const name = options.browser ?? "lightpanda";
  if (name === "chrome") {
    const browser = await chromium.launch({ channel: "chrome", headless: true, args: [CHROME_NETWORK_FLAGS] });
    return new Renderer(browser, null, options);
  }
  const port = await freePort();
  const proc = spawn(options.lightpanda ?? "lightpanda", ["serve", "--host", "127.0.0.1", "--port", String(port)], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  proc.stderr?.on("data", (d) => (stderr = (stderr + d).slice(-2000)));
  const spawnError = new Promise<never>((_, reject) =>
    proc.once("error", (e) =>
      reject(new Error(`Could not start Lightpanda: ${e.message}. Install it from https://lightpanda.io or render with --browser chrome.`)),
    ),
  );
  const until = Date.now() + 10_000;
  for (;;) {
    try {
      const browser = await Promise.race([chromium.connectOverCDP(`http://127.0.0.1:${port}`), spawnError]);
      return new Renderer(browser, proc, options);
    } catch (e) {
      if (Date.now() > until || proc.exitCode !== null) {
        proc.kill();
        throw new Error(`Could not connect to Lightpanda: ${(e as Error).message}\n${stderr}`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

export class Renderer {
  #browser: Browser;
  #process: ChildProcess | null;
  #options: RendererOptions;
  /** Lightpanda renders one page at a time. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(browser: Browser, proc: ChildProcess | null, options: RendererOptions) {
    this.#browser = browser;
    this.#process = proc;
    this.#options = options;
  }

  render(request: RenderRequest): Promise<RenderResult> {
    if (!this.#process) return this.#render(request);
    const run = this.#queue.then(() => this.#render(request));
    this.#queue = run.catch(() => {});
    return run;
  }

  async close() {
    await this.#browser.close().catch(() => {});
    this.#process?.kill();
  }

  async #context(): Promise<{ context: BrowserContext; dispose: () => Promise<void> }> {
    try {
      const context = await this.#browser.newContext();
      return { context, dispose: () => context.close() };
    } catch {
      // Lightpanda has a single context.
      const context = this.#browser.contexts()[0];
      return { context, dispose: async () => {} };
    }
  }

  async #render(request: RenderRequest): Promise<RenderResult> {
    const timeout = this.#options.timeout ?? 10_000;
    const pageUrl = new URL(request.url);
    const upstream = new URL(request.upstream);
    const allowed = new Set(this.#options.allowHosts ?? []);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(request.headers ?? {})) if (FORWARDED.includes(k.toLowerCase())) headers[k.toLowerCase()] = v;
    const preload: RenderResult["preload"] = [];
    const failure = (message: string): RenderResult => ({ ok: false, html: request.html, preload: [], errors: [message], warnings: [] });

    const { context, dispose } = await this.#context();
    const page = await context.newPage();
    try {
      await page.route("**/*", async (route: Route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== pageUrl.origin) {
          if (allowed.has(url.host) || allowed.has(url.hostname)) return route.continue();
          return route.abort("blockedbyclient");
        }
        if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
          return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: prepare(request.html, timeout) });
        }
        const type = req.resourceType();
        if ((type === "script" || type === "stylesheet") && req.method() === "GET") {
          preload.push({ url: url.pathname + url.search, as: type === "script" ? "script" : "style" });
        }
        try {
          const response = await fetch(new URL(url.pathname + url.search, upstream), {
            method: req.method(),
            headers: { ...req.headers(), ...headers, "x-earkeep-render": "subrequest" },
            body: (req.postDataBuffer() as unknown as BodyInit | null) ?? undefined,
            redirect: "manual",
          });
          const out: Record<string, string> = {};
          response.headers.forEach((v, k) => {
            if (!DROPPED_RESPONSE_HEADERS.has(k)) out[k] = v;
          });
          await route.fulfill({ status: response.status, headers: out, body: Buffer.from(await response.arrayBuffer()) });
        } catch {
          await route.abort("failed").catch(() => {});
        }
      });
      await page.goto(request.url, { waitUntil: "commit", timeout });
      const outcome = await page.evaluate(renderOutcome);
      if (!outcome.ok) return { ...outcome, html: request.html, preload: [] };
      const html = await page.evaluate(serializeDocument, ["script[data-earkeep-renderer]", ...(this.#options.strip ?? [])]);
      return { ...outcome, html, preload };
    } catch (e) {
      return failure((e as Error).message);
    } finally {
      await page.close().catch(() => {});
      await dispose().catch(() => {});
    }
  }
}

/** Mark the page as a server render and install the hooks before any of its scripts. */
function prepare(html: string, timeout: number): string {
  const hooks = `<script data-earkeep-renderer>(${installRenderHooks.toString()})(${timeout});</script>`;
  let out = html;
  if (/<html[\s>]/i.test(out)) out = out.replace(/<html(?=[\s>])/i, '<html data-earkeep-render="server"');
  else out = `<html data-earkeep-render="server">${out}`;
  const head = /<head(?=[\s>])[^>]*>/i;
  if (head.test(out)) return out.replace(head, (m) => m + hooks);
  return out.replace(/<html[^>]*>/i, (m) => m + hooks);
}

/** `Link` header values for what the page loaded. */
export function linkHeader(preload: RenderResult["preload"]): string | null {
  if (!preload.length) return null;
  const seen = new Set<string>();
  return preload
    .filter((p) => !seen.has(p.url) && seen.add(p.url))
    .map((p) => (p.as === "script" ? `<${p.url}>; rel=modulepreload` : `<${p.url}>; rel=preload; as=style`))
    .join(", ");
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      // Listening on TCP: its address is a port, never a pipe's name.
      const port = (address as AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}
