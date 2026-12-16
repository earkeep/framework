/**
 * Rendering a page in process: the app's modules are loaded once, and each render parses the page into a
 * document of its own, lets its elements upgrade and connect, waits until every pending task has finished,
 * and serializes what the page ended up as.
 */
import { install, customElements, pages, runtime, type Page } from "./install.ts";
import { connectTree, Document, Element, shadowOf, type Node } from "./dom/nodes.ts";
import { DEV, defineTables, overlayFilesOf, RUN, type BuildTables, type ResumeTables } from "../server_protocol.ts";
import { parseDocument, serializeDocument } from "./dom/html.ts";
import { Window } from "./window.ts";
import { writeResume } from "./resume.ts";
import { checkResume } from "./resume_check.ts";
import { chunksOf, cutChunks } from "./resume_chunks.ts";

/** Serves the page's own requests: a server, a service binding, the app's own handler. */
export type Fetcher = (request: Request) => Promise<Response>;

export interface PageSetup {
  window: Window;
  document: Document;
  url: URL;
  headers: Headers;
}

/** What the renderer needs of the client build to write resumable pages: the tables the build generated and the URL of
 * its runtime entry. It is the shape of `earkeep-resume.json`, which a client build writes at its root. */
export interface ResumeBuild {
  tables: BuildTables | ResumeTables;
  /** The runtime entry's URL, as the visitor's browser resolves it: the page gets the head bootstrap that imports it on the first wake. */
  entry?: string;
}

export interface RendererOptions {
  /** Hosts other than the page's own that the page may request during the render. */
  allowHosts?: string[];
  /** Give up on a page after this long, default 10 s. */
  timeout?: number;
  /** Elements to leave out of the result, as CSS selectors. */
  strip?: string[];
  /** The chunks to load with a source module of the app, for the page's views that load a services file: the
   * module as the build manifest names it (the project-relative path) to the URLs of its chunk and the chunks it
   * imports. `chunksFrom(manifest)` makes it. Without it, only the page's own scripts and styles are preloaded. */
  chunks?: (file: string) => string[];
  /** Runs in each render, before the page's elements upgrade: per-request work such as picking a language. */
  setup?: (page: PageSetup) => void | Promise<void>;
  /** The client build's tables and runtime entry (SSR-23): a function is asked in each render, so a development
   * server hands over the current ones. The dev plugin and the `earkeep-ssr` command find them on their own (the build
   * writes `earkeep-resume.json`); a renderer made by hand passes them, from that file. A render without them fails. */
  build?: ResumeBuild | (() => ResumeBuild | Promise<ResumeBuild>);
  /** Re-parse the output and fail on a path that misses its node (SSR-27). Default: in development builds. */
  check?: boolean;
  /** Cut the page into chunks (`RenderResult.chunks`), so that a browser reading the first wakes its hosts while the next is
   * in flight (SSR-35). */
  stream?: boolean;
}

export interface RenderRequest {
  /** The public URL of the page, as the visitor asked for it. */
  url: string;
  /** The page as the server would send it. */
  html: string;
  /** Headers of the visitor's request. Cookies, authorization, language and user agent go with the page's own
   * requests; the language and user agent are the navigator's. */
  headers?: HeadersInit;
  /** Serves the page's requests to its own origin, default the runtime's fetch to the page's URL. */
  fetch?: Fetcher;
}

export interface RenderResult {
  ok: boolean;
  /** The rendered page, or the original page when the render failed. */
  html: string;
  /** With `stream`: the page cut after each child of `<body>` that holds a host, whole hosts in each chunk, the state
   * of their models after them (SSR-35); `html` is the chunks joined. */
  chunks?: string[];
  errors: string[];
  warnings: string[];
  /** Same-origin scripts and styles the page loads, for `Link: preload` headers. */
  preload: { url: string; as: "script" | "style" }[];
}

/** The lookup of each plain `{ v, tags }` a render is given, made once: a build's tables are the same object in every render. */
const lookups = new WeakMap<BuildTables, ResumeTables>();
const lookupOf = (tables: BuildTables | ResumeTables): ResumeTables =>
  "indexOf" in tables ? tables : (lookups.get(tables) ?? lookups.set(tables, defineTables(tables)).get(tables)!);

const FORWARDED = ["cookie", "authorization", "accept-language", "user-agent"];

export function createRenderer(options: RendererOptions = {}): Renderer {
  install();
  return new Renderer(options);
}

export class Renderer {
  readonly #options: RendererOptions;

  constructor(options: RendererOptions) {
    this.#options = options;
  }

  render(request: RenderRequest): Promise<RenderResult> {
    const render = new Render(this.#options, request);
    return pages.run(render.handle, () => render.run());
  }
}

/** A fetcher that sends the page's requests to `upstream` (an origin such as "http://localhost:3000"). */
export function upstreamFetcher(upstream: string): Fetcher {
  const origin = new URL(upstream);
  return (request) => {
    const url = new URL(request.url);
    return runtime.fetch(new Request(new URL(url.pathname + url.search, origin), request), { redirect: "manual" });
  };
}

/** The path of an element, through shadow hosts, for messages. */
export function pathOf(el: Element): string {
  const parts: string[] = [];
  for (let n: Node | null = el; n instanceof Element;) {
    parts.unshift(n.localName + (n.id ? `#${n.id}` : ""));
    const parent: Node | null = n.parentNode;
    n = parent && parent.nodeType === 11 && "host" in parent ? (parent.host as Element) : parent;
  }
  return parts.join(" > ");
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

class Render implements Page {
  readonly window: Window;
  readonly document: Document;
  readonly timers = new Set<unknown>();
  /** What the render's code finds in AsyncLocalStorage: this page, until the render lets go of it. */
  readonly handle: { page: Render | null } = { page: this };
  readonly #options: RendererOptions;
  readonly #request: RenderRequest;
  readonly #url: URL;
  readonly #headers: Headers;
  readonly #pending = new Set<Promise<unknown>>();
  readonly #errors: string[] = [];
  readonly #warnings: string[] = [];
  readonly #warned = new Set<string>();
  #build: ResumeBuild | null = null;
  #failed = false;
  #done = false;
  #finish: () => void = () => {};

  constructor(options: RendererOptions, request: RenderRequest) {
    this.#options = options;
    this.#request = request;
    this.#url = new URL(request.url);
    this.#headers = new Headers(request.headers);
    this.document = new Document(customElements);
    this.document.cookie = this.#headers.get("cookie") ?? "";
    // Closes over the handle only: an effect keeps this function for good, and the handle is emptied with the render.
    const handle = this.handle;
    this.document[RUN] = (fn) => pages.run(handle, fn);
    this.window = new Window(this.document, this.#url, this.#headers, customElements, this);
    this.window.addEventListener("pending-task", (event) => {
      const complete = (event as Event & { complete?: Promise<unknown> }).complete;
      if (complete && typeof complete.then === "function") this.#track(complete, true);
    });
    this.window.addEventListener("error", (event) => {
      if (!(event instanceof ErrorEvent)) return;
      event.preventDefault();
      const el = (event as ErrorEvent & { earkeepElement?: Element }).earkeepElement;
      const where = el ? ` in ${pathOf(el)}` : "";
      const stack = event.error instanceof Error ? `\n${event.error.stack}` : "";
      this.#fail(`${event.message}${where}${stack}`);
    });
  }

  warn(api: string, what: string) {
    if (this.#warned.has(api)) return;
    this.#warned.add(api);
    const el = (globalThis as { __earkeepCurrent?: Element | null }).__earkeepCurrent;
    this.#warnings.push(`${api} is not available in the server render; ${what}${el ? ` (used by ${pathOf(el)})` : ""}`);
  }

  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    let response: Promise<Response>;
    try {
      const request =
        input instanceof Request ? new Request(input, init) : new Request(new URL(String(input), this.window.location.href), init);
      const url = new URL(request.url);
      const allowed = this.#options.allowHosts ?? [];
      if (url.origin === this.#url.origin) {
        const headers = new Headers(request.headers);
        for (const name of FORWARDED) {
          const value = this.#headers.get(name);
          if (value !== null && !headers.has(name)) headers.set(name, value);
        }
        headers.set("x-earkeep-render", "subrequest");
        response = (this.#request.fetch ?? runtime.fetch)(new Request(request, { headers }));
      } else if (allowed.includes(url.host) || allowed.includes(url.hostname)) {
        response = runtime.fetch(request);
      } else {
        throw new TypeError(`${url.href} is not reachable during the server render: its host is not in allowHosts`);
      }
    } catch (error) {
      response = Promise.reject(error);
    }
    this.#track(response, false);
    return response;
  }

  /** Wait for `task`; a task the page announced fails the render when it fails. */
  #track(task: Promise<unknown>, announced: boolean) {
    this.#pending.add(task);
    task.then(
      () => this.#pending.delete(task),
      (error: unknown) => {
        this.#pending.delete(task);
        if (announced) this.#fail(`A pending task failed: ${messageOf(error)}`);
      },
    );
  }

  #fail(message: string) {
    if (this.#done) return;
    this.#errors.push(message);
    this.#failed = true;
    this.#finish();
  }

  async run(): Promise<RenderResult> {
    const doc = this.document;
    try {
      const build = this.#options.build;
      this.#build = typeof build === "function" ? await build() : (build ?? null);
      if (!Array.isArray(this.#build?.tables?.tags))
        throw new Error("The renderer has no resume tables: pass `build` (the client build's earkeep-resume.json).");
      parseDocument(this.#request.html, doc);
      doc.documentElement!.setAttribute("data-earkeep-render", "server");
      await this.#options.setup?.({ window: this.window, document: doc, url: this.#url, headers: this.#headers });
      customElements.documents.add(doc);
      connectTree(doc);
      await this.#settle();
    } catch (error) {
      this.#fail(error instanceof Error ? String(error.stack) : String(error));
    }
    const result = this.#result();
    this.#dispose();
    return result;
  }

  #result(): RenderResult {
    let html = "";
    let chunks: string[] | undefined;
    if (!this.#failed) {
      const doc = this.document;
      doc.documentElement!.removeAttribute("data-earkeep-render");
      // Hosts inside what is stripped are gone before the scripts are written, so the check counts the page's.
      for (const selector of this.#options.strip ?? []) {
        for (const el of [...everyElement(doc)]) if (el.matches(selector)) el.parentNode!.removeChild(el);
      }
      const { tables, entry } = this.#build!;
      const resumed = writeResume(doc, { tables: lookupOf(tables), entry });
      const mark = this.#options.stream ? cutChunks(doc) : null;
      html = serializeDocument(doc, { shadowRoots: true });
      if (mark) {
        chunks = chunksOf(html, mark);
        html = chunks.join("");
      }
      this.#warnings.push(...resumed.skipped);
      if (this.#options.check ?? DEV) {
        for (const problem of checkResume(html, resumed.hosts))
          this.#errors.push(`The resumable page does not match its scripts: ${problem}`);
        this.#failed = this.#errors.length > 0;
      }
    }
    const outcome = { ok: !this.#failed, errors: this.#errors, warnings: this.#warnings };
    if (this.#failed) return { ...outcome, html: this.#request.html, preload: [] };
    return { ...outcome, html, ...(chunks ? { chunks } : {}), preload: preloadOf(this.document, this.#url, this.#options.chunks) };
  }

  /** Done: the page's elements connected, every pending task finished, and nothing new started meanwhile. */
  #settle(): Promise<void> {
    const timeout = this.#options.timeout ?? 10_000;
    return new Promise<void>((resolve) => {
      const timer = runtime.setTimeout(
        () => this.#fail(`The page did not finish rendering within ${timeout} ms (${this.#pending.size} pending tasks)`),
        timeout,
      );
      this.#finish = () => {
        runtime.clearTimeout(timer);
        resolve();
      };
      void this.#quiet().then(() => this.#finish());
    });
  }

  async #quiet() {
    const tick = () => new Promise((r) => runtime.setTimeout(r, 0));
    for (;;) {
      await tick();
      if (this.#done) return;
      if (this.#pending.size) {
        await Promise.allSettled([...this.#pending]);
        continue;
      }
      await tick();
      if (!this.#pending.size) return;
    }
  }

  /** Disconnect the page, so its overlays stop and its models release what they hold, and clear its timers. */
  #dispose() {
    this.#done = true;
    customElements.documents.delete(this.document);
    this.document.documentElement?.remove();
    for (const timer of this.timers) runtime.clearTimeout(timer as never);
    this.timers.clear();
    // Once its teardown has run (disconnected elements stop their overlays a microtask later), code still
    // running in the page's context finds no page: the idle window.
    runtime.setTimeout(() => (this.handle.page = null), 0);
  }
}

function* everyElement(root: Node): Generator<Element> {
  for (let n = root.firstChild; n; n = n.nextSibling) {
    if (n instanceof Element) {
      yield n;
      const shadow = shadowOf(n);
      if (shadow) yield* everyElement(shadow);
    }
    yield* everyElement(n);
  }
}

/** Module scripts and stylesheets of the page's own origin, and the chunks of the services files that the views it
 * drew loaded (the views list them as they connect, in the page's own list on the global object). */
function preloadOf(doc: Document, url: URL, chunks?: (file: string) => string[]): RenderResult["preload"] {
  const out: RenderResult["preload"] = [];
  const add = (href: string | null, as: "script" | "style") => {
    // Found by having the attribute.
    const target = new URL(href!, url);
    if (target.origin === url.origin) out.push({ url: target.pathname + target.search, as });
  };
  for (const el of doc.querySelectorAll('script[type="module"][src]')) add(el.getAttribute("src"), "script");
  for (const el of doc.querySelectorAll('link[rel="stylesheet"][href]')) add(el.getAttribute("href"), "style");
  const drawn = overlayFilesOf(doc);
  for (const file of drawn ?? []) for (const chunk of chunks?.(file) ?? []) add(chunk, "script");
  return out;
}

/** `Link` header value for what the page loads. */
export function linkHeader(preload: RenderResult["preload"]): string | null {
  if (!preload.length) return null;
  const seen = new Set<string>();
  return preload
    .filter((p) => !seen.has(p.url) && seen.add(p.url))
    .map((p) => (p.as === "script" ? `<${p.url}>; rel=modulepreload` : `<${p.url}>; rel=preload; as=style`))
    .join(", ");
}
