/** The renderer's own behaviour, with elements of plain custom element classes. */
import { describe, it, expect, vi } from "vitest";
import { createRenderer, linkHeader, type Fetcher } from "../../src/ssr/render.ts";
import { build } from "./build.ts";
import { customElements, runtime } from "../../src/ssr/install.ts";
import { HTMLElement } from "../../src/ssr/dom/nodes.ts";
import { html, render as draw } from "../../src/template.ts";
import { LightSlots } from "../../src/slots.ts";

/** An element that runs `connected` as it connects, in the page's render. */
function element(name: string, connected: (el: HTMLElement) => void) {
  customElements.define(
    name,
    class extends HTMLElement {
      connectedCallback() {
        connected(this);
      }
    },
  );
}

const pending = (el: HTMLElement, complete: unknown) =>
  el.dispatchEvent(Object.assign(new Event("pending-task", { bubbles: true }), { complete }));

const renderer = createRenderer({ build });
const render = (body: string, options: { fetch?: Fetcher; headers?: HeadersInit; url?: string; r?: typeof renderer } = {}) =>
  (options.r ?? renderer).render({
    url: options.url ?? "https://app.test/page",
    html: `<!doctype html><body>${body}</body>`,
    headers: options.headers,
    fetch: options.fetch,
  });

describe("pending tasks", () => {
  it("are waited for, including ones that start as others finish, and ignored when they are not promises (SSR-4)", async () => {
    let finished = false;
    element("x-waits", (el) => {
      pending(el, undefined);
      pending(el, { then: 1 });
      pending(
        el,
        new Promise<void>((r) => setTimeout(r, 5)).then(() =>
          pending(
            el,
            new Promise<void>((r) => setTimeout(r, 5)).then(() => void (finished = true)),
          ),
        ),
      );
    });
    const result = await render("<x-waits></x-waits>");
    expect(result.ok).toBe(true);
    expect(finished).toBe(true);
  });

  it("are waited for when they start just as the page seemed done (SSR-4)", async () => {
    let finished = false;
    element("x-starts-late", (el) =>
      setTimeout(
        () =>
          setTimeout(
            () =>
              pending(
                el,
                new Promise<void>((r) => setTimeout(r, 5)).then(() => void (finished = true)),
              ),
            0,
          ),
        0,
      ),
    );
    expect((await render("<x-starts-late></x-starts-late>")).ok).toBe(true);
    expect(finished).toBe(true);
  });

  it("fail the render when they fail", async () => {
    element("x-task-fails", (el) => pending(el, Promise.reject("no reason")));
    const result = await render("<x-task-fails></x-task-fails>");
    expect(result.errors).toEqual(["A pending task failed: no reason"]);
    element("x-task-fails-error", (el) => pending(el, Promise.reject(new Error("with a reason"))));
    expect((await render("<x-task-fails-error></x-task-fails-error>")).errors).toEqual(["A pending task failed: with a reason"]);
  });
});

describe("errors", () => {
  it("fail the render without a path when no element is known", async () => {
    element("x-reports-alone", () => dispatchEvent(new ErrorEvent("error", { message: "alone", cancelable: true })));
    expect((await render("<x-reports-alone></x-reports-alone>")).errors).toEqual(["alone"]);
  });

  it("fail the render with the element's path, its id and through shadow hosts (SSR-3)", async () => {
    element("x-throws-inside", (el) => {
      const root = el.attachShadow({ mode: "open" });
      const inner = el.ownerDocument!.createElement("i");
      inner.id = "deep";
      root.append(inner);
      const event = new ErrorEvent("error", { message: "broke", error: "a string", cancelable: true });
      Object.defineProperty(event, "earkeepElement", { value: inner });
      dispatchEvent(event);
    });
    const result = await render('<main id="m"><x-throws-inside></x-throws-inside></main>');
    expect(result.errors).toEqual(["broke in html > body > main#m > x-throws-inside > i#deep"]);
  });

  it("fail it with the stack of what a callback threw, and leave other error events alone", async () => {
    element("x-callback-throws", () => {
      dispatchEvent(new Event("error"));
      throw new Error("from a callback");
    });
    const result = await render("<x-callback-throws></x-callback-throws>");
    expect(result.errors).toEqual([expect.stringMatching(/^from a callback in html > body > x-callback-throws\nError: from a callback\n/)]);
  });

  it("fail it when setup throws", async () => {
    const throwing = createRenderer({
      build,
      setup: () => {
        throw "plain";
      },
    });
    expect((await render("", { r: throwing })).errors).toEqual(["plain"]);
    const erring = createRenderer({
      build,
      setup: async () => {
        throw new Error("setup");
      },
    });
    expect((await render("", { r: erring })).errors).toEqual([expect.stringMatching(/^Error: setup\n/)]);
  });

  it("after the render are no longer the render's", async () => {
    let late!: () => void;
    element("x-late-error", (el) => {
      late = () => el.dispatchEvent(new Event("late"));
      el.addEventListener("late", () => {
        throw new Error("too late");
      });
    });
    const result = await render("<x-late-error></x-late-error>");
    expect(result.ok).toBe(true);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    late();
    error.mockRestore();
    expect(result.errors).toEqual([]);
  });

  it("stop waiting for what is still pending", async () => {
    element("x-fails-while-waiting", (el) => {
      pending(el, new Promise(() => {}));
      setTimeout(() => pending(el, Promise.reject(new Error("meanwhile"))), 5);
    });
    const result = await render("<x-fails-while-waiting></x-fails-while-waiting>");
    expect(result.errors).toEqual(["A pending task failed: meanwhile"]);
  });
});

describe("after the render", () => {
  it("lets go of the page: code still running in its context finds the idle window", async () => {
    let resume!: () => void;
    let seen = "";
    element("x-outlives", () => {
      void new Promise<void>((r) => (resume = r)).then(() => void (seen = location.href));
    });
    await render("<x-outlives></x-outlives>");
    await new Promise((r) => setTimeout(r, 5));
    resume();
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toBe("http://localhost/");
  });
});

describe("the page's requests", () => {
  it("carry the visitor's headers to the page's origin, unless the page set its own (SSR-2)", async () => {
    const seen: Request[] = [];
    element("x-fetches", () => {
      void fetch("/one");
      void fetch(new URL("https://app.test/two"), { headers: { cookie: "own=1" } });
      void fetch(new Request("https://app.test/three", { method: "POST", body: "b" }), { method: "PUT" });
    });
    await render("<x-fetches></x-fetches>", {
      headers: { cookie: "session=a", authorization: "Bearer t", "accept-language": "cs", "user-agent": "agent/1", "x-other": "no" },
      fetch: async (r) => (seen.push(r), new Response("")),
    });
    expect(
      seen.map((r) => [
        r.method,
        r.url,
        r.headers.get("cookie"),
        r.headers.get("authorization"),
        r.headers.get("accept-language"),
        r.headers.get("user-agent"),
        r.headers.get("x-other"),
      ]),
    ).toEqual([
      ["GET", "https://app.test/one", "session=a", "Bearer t", "cs", "agent/1", null],
      ["GET", "https://app.test/two", "own=1", "Bearer t", "cs", "agent/1", null],
      ["PUT", "https://app.test/three", "session=a", "Bearer t", "cs", "agent/1", null],
    ]);
  });

  it("go to the runtime for allowed hosts, and fail for others (SSR-2)", async () => {
    const allowing = createRenderer({ build, allowHosts: ["api.test", "other.test:8443"] });
    const reached: string[] = [];
    const runtimeFetch = vi.spyOn(runtime, "fetch").mockImplementation(async (r) => (reached.push((r as Request).url), new Response("")));
    const failures: string[] = [];
    element("x-reaches", () => {
      void fetch("https://api.test/a");
      void fetch("https://other.test:8443/b");
      fetch("https://blocked.test/c").catch((e: Error) => failures.push(e.message));
      fetch("http://[bad").catch((e: Error) => failures.push(e.name));
      // The page's own origin, without a fetcher: the runtime.
      void fetch("/own");
    });
    try {
      await render("<x-reaches></x-reaches>", { r: allowing });
    } finally {
      runtimeFetch.mockRestore();
    }
    expect(reached).toEqual(["https://api.test/a", "https://other.test:8443/b", "https://app.test/own"]);
    expect(failures).toEqual([
      "https://blocked.test/c is not reachable during the server render: its host is not in allowHosts",
      "TypeError",
    ]);
  });
});

describe("the result", () => {
  it("warns once per API, naming the element that used it", async () => {
    element("x-warns", (el) => {
      (globalThis as { __earkeepCurrent?: unknown }).__earkeepCurrent = el;
      matchMedia("(x)");
      (globalThis as { __earkeepCurrent?: unknown }).__earkeepCurrent = null;
      matchMedia("(y)");
      requestAnimationFrame(() => {});
    });
    expect((await render("<x-warns></x-warns>")).warnings).toEqual([
      "matchMedia() is not available in the server render; no query matches (used by html > body > x-warns)",
      "requestAnimationFrame() is not available in the server render; it never calls back",
    ]);
  });

  it("leaves out stripped elements, in shadow trees too, and preloads only the page's own scripts and styles", async () => {
    element("x-shadowed", (el) => (el.attachShadow({ mode: "open" }).innerHTML = '<p class="drop">x</p><p>keep</p>'));
    const stripping = createRenderer({ build, strip: [".drop"] });
    const result = await render(
      `<div class="drop"><b></b></div><x-shadowed></x-shadowed>
       <script type="module" src="https://cdn.test/a.js"></script><script type="module" src="/b.js?v=1"></script><script src="/classic.js"></script>
       <link rel="stylesheet" href="/c.css"><link rel="icon" href="/i.png">`,
      { r: stripping },
    );
    expect(result.html).not.toContain("drop");
    expect(result.html).toContain("<p>keep</p>");
    expect(result.preload).toEqual([
      { url: "/b.js?v=1", as: "script" },
      { url: "/c.css", as: "style" },
    ]);
  });

  it("makes Link headers, each URL once", () => {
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

describe("slots in light DOM", () => {
  it("are drawn between comment markers, the start of one showing its fallback saying so (SL-11)", async () => {
    element("x-slotted", (el) => {
      const slots = new LightSlots(el as never);
      draw(html`<h2><slot name="title">Untitled</slot></h2><div><slot></slot></div>`, el as never, { host: el });
      slots.fill();
    });
    const slotted = createRenderer({ build: { tables: { v: 1, tags: ["x-slotted"] } } });
    const result = await slotted.render({
      url: "https://app.test/",
      html: "<!doctype html><html><body><x-slotted><p>given</p></x-slotted></body></html>",
    });
    expect(result.errors).toEqual([]);
    expect(result.html).toContain("<h2><!--slot fallback-->Untitled<!--/slot--></h2><div><!--slot--><p>given</p><!--/slot--></div>");
    // No marker of the framework's own parts: those are the host's script.
    expect(result.html).not.toContain("<!--[-->");
    expect(result.html).toContain('<script type="application/earkeep+json">');
  });
});
