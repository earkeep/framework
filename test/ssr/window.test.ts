/** The window of one render. */
import { describe, it, expect } from "vitest";
import { notificationClass, observerClass, Window } from "../../src/ssr/window.ts";
import { CustomElementRegistry, Document } from "../../src/ssr/dom/nodes.ts";

function make(url = "https://app.test/a?b=1#c", headers: HeadersInit = {}) {
  const warnings: string[] = [];
  const registry = new CustomElementRegistry();
  const doc = new Document(registry);
  const window = new Window(doc, new URL(url), new Headers(headers), registry, {
    warn: (api, what) => void warnings.push(`${api}: ${what}`),
  });
  return { window, doc, warnings, registry };
}

describe("the window", () => {
  it("is its document's view, and reaches the runtime's globals", () => {
    const { window, doc, registry } = make();
    expect(doc.defaultView).not.toBeNull();
    expect([window.window, window.self, window.document, window.customElements]).toEqual([window, window, doc, registry]);
    const w = window as unknown as Record<string, unknown>;
    expect(w.setTimeout).toBe(globalThis.setTimeout);
    expect("setTimeout" in window && "location" in window && !("nothingAtAll" in window)).toBe(true);
    w.own = 1;
    expect(w.own).toBe(1);
    expect([window.devicePixelRatio, window.innerWidth, window.innerHeight]).toEqual([1, 0, 0]);
    // Its own methods work through it.
    const heard: string[] = [];
    window.addEventListener("x", () => heard.push("x"));
    window.dispatchEvent(new Event("x"));
    expect(heard).toEqual(["x"]);
    window.scrollTo();
    window.scrollBy();
    window.cancelAnimationFrame(0);
  });

  it("stands in for what a server has no use for, warning", () => {
    const { window, warnings } = make();
    const query = window.matchMedia("(min-width: 1px)");
    expect([query.matches, query.media, query.dispatchEvent()]).toEqual([false, "(min-width: 1px)", false]);
    query.addListener();
    query.removeListener();
    query.addEventListener();
    query.removeEventListener();
    expect(window.requestAnimationFrame(() => {})).toBe(0);
    const style = window.getComputedStyle(null as never);
    style.setProperty("color", "red");
    expect(style.getPropertyValue("color")).toBe("");
    expect(warnings).toEqual([
      "matchMedia(): no query matches",
      "requestAnimationFrame(): it never calls back",
      "getComputedStyle(): there is no layout, so it has no styles",
    ]);
  });
});

describe("location and history", () => {
  it("read the page's URL, and move with pushState and replaceState", () => {
    const { window, warnings } = make();
    const l = window.location;
    expect([l.href, l.origin, l.protocol, l.host, l.hostname, l.port, l.pathname, l.search, l.hash, String(l)]).toEqual([
      "https://app.test/a?b=1#c",
      "https://app.test",
      "https:",
      "app.test",
      "app.test",
      "",
      "/a",
      "?b=1",
      "#c",
      "https://app.test/a?b=1#c",
    ]);
    const h = window.history;
    expect([h.state, h.length]).toEqual([null, 1]);
    h.pushState({ n: 1 }, "", "/b");
    expect([h.state, l.pathname]).toEqual([{ n: 1 }, "/b"]);
    h.replaceState({ n: 2 }, "");
    h.replaceState({ n: 3 }, "", null);
    expect([h.state, l.pathname]).toEqual([{ n: 3 }, "/b"]);
    expect(() => h.pushState(null, "", "https://elsewhere.test/")).toThrow(/not on this page's origin/);
    h.back();
    h.forward();
    h.go();
    l.assign();
    l.replace();
    l.reload();
    expect(warnings).toEqual([
      "location.assign(): the page does not navigate",
      "location.replace(): the page does not navigate",
      "location.reload(): the page does not navigate",
    ]);
  });
});

describe("storage", () => {
  it("is in memory, one per window, and warns when read", () => {
    const { window, warnings } = make();
    const s = window.localStorage;
    s.setItem("a", 1 as never);
    expect([s.length, s.key(0), s.key(5), s.getItem("a"), s.getItem("b")]).toEqual([1, "a", null, "1", null]);
    s.removeItem("a");
    s.setItem("c", "d");
    s.clear();
    expect(s.length).toBe(0);
    expect(make().window.localStorage).not.toBe(s);
    expect(window.sessionStorage).not.toBe(s);
    // Once per read here; a render says it once.
    expect(warnings).toEqual(["localStorage: it is empty and in memory", "localStorage: it is empty and in memory"]);
  });
});

describe("the navigator", () => {
  it("speaks the visitor's language and user agent", () => {
    const { window } = make("https://app.test/", { "accept-language": "cs-CZ, en;q=0.8", "user-agent": "Test/1" });
    expect([window.navigator.language, window.navigator.languages, window.navigator.userAgent]).toEqual([
      "cs-CZ",
      ["cs-CZ", "en"],
      "Test/1",
    ]);
    const plain = make().window.navigator;
    expect([plain.language, plain.languages, plain.userAgent, plain.onLine, plain.cookieEnabled]).toEqual([
      "en-US",
      ["en-US"],
      "earkeep-ssr",
      true,
      true,
    ]);
  });

  it("denies the clipboard and the location", async () => {
    const { window, warnings } = make();
    await expect(window.navigator.clipboard.readText()).rejects.toThrow(/Not allowed during a server render/);
    const denied: unknown[] = [];
    window.navigator.geolocation.getCurrentPosition(null, (e) => denied.push(e));
    window.navigator.geolocation.getCurrentPosition(null);
    expect(window.navigator.geolocation.watchPosition(null, (e) => denied.push(e))).toBe(0);
    window.navigator.geolocation.clearWatch();
    expect(denied).toEqual([expect.objectContaining({ code: 1 }), expect.objectContaining({ code: 1 })]);
    expect(warnings).toContain("navigator.clipboard: it is denied, as when permission is refused");
    expect(warnings).toContain("navigator.geolocation: it is denied, as when permission is refused");
  });
});

describe("stand-in classes", () => {
  it("observe nothing", () => {
    const warnings: string[] = [];
    const Observer = observerClass("ResizeObserver", (api) => void warnings.push(api));
    expect(Observer.name).toBe("ResizeObserver");
    const o = new Observer(() => {});
    o.observe();
    o.unobserve();
    o.disconnect();
    expect(o.takeRecords()).toEqual([]);
    expect(warnings).toEqual(["ResizeObserver"]);
  });

  it("deny notifications", async () => {
    const warnings: string[] = [];
    const Notification = notificationClass((api) => void warnings.push(api)) as unknown as {
      new (): unknown;
      permission: string;
      requestPermission(): Promise<string>;
    };
    expect(() => new Notification()).toThrow(/not allowed/);
    expect(Notification.permission).toBe("denied");
    expect(await Notification.requestPermission()).toBe("denied");
    expect(warnings).toEqual(["Notification", "Notification", "Notification"]);
  });
});
