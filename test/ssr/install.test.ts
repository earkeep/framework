/** The server DOM as the runtime's globals, per page where it must be. */
import { describe, it, expect, vi } from "vitest";
import { currentWindow, customElements, install, pages, runtime, type Page } from "../../src/ssr/install.ts";
import { EventTargetImpl } from "../../src/ssr/dom/events.ts";
import { Document as ServerDocument, HTMLElement as ServerHTMLElement } from "../../src/ssr/dom/nodes.ts";
import { Window } from "../../src/ssr/window.ts";

const g = globalThis as unknown as Record<string, unknown>;

/** A page as a render is one, without the render. */
function fakePage(url = "https://page.test/") {
  const doc = new ServerDocument(customElements);
  const page: Page = {
    window: new Window(doc, new URL(url), new Headers(), customElements, { warn: () => {} }),
    fetch: async () => new Response("from the page"),
    timers: new Set(),
    warn: () => {},
  };
  return page;
}

describe("the globals", () => {
  it("are the server DOM's classes and the shared registry", () => {
    expect([g.HTMLElement, g.customElements, g.Window]).toEqual([ServerHTMLElement, customElements, Window]);
    for (const name of ["Node", "Text", "Comment", "Element", "DocumentFragment", "ShadowRoot", "Document", "Range", "CSSStyleSheet"])
      expect(typeof g[name], name).toBe("function");
    // Installing again changes nothing.
    install();
    expect(g.HTMLElement).toBe(ServerHTMLElement);
  });

  it("answer for an idle window outside a render", () => {
    expect(location.href).toBe("http://localhost/");
    expect(window).toBe(currentWindow());
    expect(currentWindow()).toBe(currentWindow());
    expect([document.body?.localName, history.length, navigator.userAgent, localStorage.length, sessionStorage.length]).toEqual([
      "body",
      1,
      "earkeep-ssr",
      0,
      0,
    ]);
    // The idle window warns about nothing.
    expect(matchMedia("(x)").matches).toBe(false);
    expect(requestAnimationFrame(() => {})).toBe(0);
    cancelAnimationFrame(0);
    expect(getComputedStyle(document.body as never).cssText).toBe("");
    scrollTo();
    scrollBy();
  });

  it("answer for the page a render runs", async () => {
    const page = fakePage("https://page.test/here");
    await pages.run({ page }, async () => {
      expect([location.pathname, document, window.location]).toEqual(["/here", page.window.document, page.window.location]);
      expect(await (await fetch("/x")).text()).toBe("from the page");
      const timer = setTimeout(() => {}, 1000);
      const interval = setInterval(() => {}, 1000);
      expect([...page.timers]).toEqual([timer, interval]);
      clearTimeout(timer);
      clearInterval(interval);
      await new Promise((r) => setTimeout(r, 1));
      // A timeout that fired is no longer the page's.
      expect([...page.timers]).toEqual([timer, interval]);
    });
  });

  it("pass fetch and timers on to the runtime outside a render", async () => {
    const fetched = vi.spyOn(runtime, "fetch").mockResolvedValue(new Response("runtime"));
    try {
      expect(await (await fetch("https://elsewhere.test/")).text()).toBe("runtime");
    } finally {
      fetched.mockRestore();
    }
    let fired = false;
    await new Promise<void>((r) => setTimeout(() => ((fired = true), r()), 1));
    expect(fired).toBe(true);
    const interval = setInterval(() => {}, 1000);
    clearInterval(interval);
  });

  it("make defined elements with new, in the current document", () => {
    class Made extends ServerHTMLElement {}
    customElements.define("x-made-by-new", Made);
    const made = new Made();
    expect([made.localName, made.ownerDocument, made.customState]).toEqual(["x-made-by-new", document, "custom"]);
    expect(() => new (class extends ServerHTMLElement {})()).toThrow(/Illegal constructor/);
  });

  it("stand in for observers and notifications, warning the page", async () => {
    const warnings: string[] = [];
    const page = { ...fakePage(), warn: (api: string) => void warnings.push(api) };
    pages.run({ page }, () => {
      new IntersectionObserver(() => {});
      new ResizeObserver(() => {});
      expect(Notification.permission).toBe("denied");
    });
    // Outside a render, nobody to warn.
    new ResizeObserver(() => {});
    expect(warnings).toEqual(["IntersectionObserver", "ResizeObserver", "Notification"]);
  });
});

describe("errors", () => {
  it("go to the window of the node they came from, else the current one, logged when nothing handles them", () => {
    const seen: string[] = [];
    const page = fakePage();
    const listen = (target: EventTargetImpl, name: string) =>
      target.addEventListener("error", (e) => {
        seen.push(`${name}: ${(e as ErrorEvent).message} ${!!(e as ErrorEvent & { earkeepElement?: unknown }).earkeepElement}`);
        e.preventDefault();
      });
    listen(page.window.document.defaultView!, "page");
    const el = page.window.document.createElement("p");
    // A listener that throws, on a node of the page.
    el.addEventListener("x", () => {
      throw new Error("from an element");
    });
    el.dispatchEvent(new Event("x"));
    // On the window itself.
    page.window.addEventListener("y", () => {
      throw new Error("from the window");
    });
    page.window.dispatchEvent(new Event("y"));
    // A node of a template, which has no window: the current window.
    pages.run({ page }, () => {
      const loose = page.window.document.templateDocument.createTextNode("t");
      loose.addEventListener("z", () => {
        throw new Error("from a template");
      });
      loose.dispatchEvent(new Event("z"));
      const other = new EventTargetImpl();
      other.addEventListener("z", () => {
        throw "not an Error";
      });
      other.dispatchEvent(new Event("z"));
    });
    expect(seen).toEqual([
      "page: from an element true",
      "page: from the window false",
      "page: from a template false",
      "page: not an Error false",
    ]);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const quiet = new EventTargetImpl();
    quiet.addEventListener("w", () => {
      throw new Error("unheard");
    });
    quiet.dispatchEvent(new Event("w"));
    expect(error).toHaveBeenCalledWith(new Error("unheard"));
    error.mockRestore();
  });
});

describe("installing", () => {
  it("brings ErrorEvent where the runtime has none, and keeps a global the runtime will not let go of", async () => {
    vi.resetModules();
    const ErrorEvent = g.ErrorEvent;
    const own = Object.getOwnPropertyDescriptor(globalThis, "history")!;
    delete g.ErrorEvent;
    Object.defineProperty(globalThis, "history", { value: "kept", configurable: false, writable: false });
    try {
      await import("../../src/ssr/install.ts");
      const Made = g.ErrorEvent as typeof globalThis.ErrorEvent;
      const event = new Made("error", { message: "m", error: 1 });
      expect([event.type, event.message, event.error, new Made("e").message, event instanceof Event]).toEqual(["error", "m", 1, "", true]);
      expect(g.history).toBe("kept");
    } finally {
      g.ErrorEvent = ErrorEvent;
    }
    void own;
  });

  it("brings its own ErrorEvent where the runtime's cannot be cancelled, as workerd's", async () => {
    vi.resetModules();
    const ErrorEvent = g.ErrorEvent;
    // As workerd's: the init's cancelable is ignored.
    g.ErrorEvent = class extends Event {
      constructor(type: string) {
        super(type);
      }
    };
    try {
      await import("../../src/ssr/install.ts");
      const event = new (g.ErrorEvent as typeof globalThis.ErrorEvent)("error", { cancelable: true });
      event.preventDefault();
      expect(event.defaultPrevented).toBe(true);
    } finally {
      g.ErrorEvent = ErrorEvent;
    }
  });
});
