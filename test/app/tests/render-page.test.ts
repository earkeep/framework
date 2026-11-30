/**
 * The code the server renderer runs inside the page (src/server/page.ts), run here directly in
 * this test's window, so each behaviour is checked without starting a browser per case.
 */
import { describe, it, expect, afterEach } from "vitest";
import { installRenderHooks, renderOutcome, serializeDocument, storyState, type PageOutcome } from "../../../src/server/page.ts";
import { settle } from "./helpers";

type W = Window & Record<string, unknown>;
const w = window as unknown as W;

function render(timeout = 2000): Promise<PageOutcome> {
  installRenderHooks(timeout);
  return w.__earkeepRender as Promise<PageOutcome>;
}

function pendingTask(complete: Promise<unknown>) {
  dispatchEvent(Object.assign(new Event("pending-task"), { complete }));
}

const restores: (() => void)[] = [];
afterEach(() => {
  while (restores.length) restores.pop()!();
  delete w.__earkeepCurrent;
});

/** Make `target[name]` undefined for this test, as in a browser that lacks it. */
function remove(target: object, name: string) {
  const own = Object.getOwnPropertyDescriptor(target, name);
  Object.defineProperty(target, name, { value: undefined, configurable: true, writable: true });
  restores.push(() => {
    if (own) Object.defineProperty(target, name, own);
    else delete (target as Record<string, unknown>)[name];
  });
}

describe("knowing when the render is done", () => {
  it("finishes once the page has loaded and nothing is pending", async () => {
    expect(await render()).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it("waits for pending tasks, including ones started by other tasks", async () => {
    let done = false;
    const outcome = render();
    let resolveFirst!: () => void;
    pendingTask(new Promise<void>((r) => (resolveFirst = r)));
    await settle();
    pendingTask(new Promise<void>((r) => setTimeout(r, 20)).then(() => void (done = true)));
    resolveFirst();
    expect((await outcome).ok).toBe(true);
    expect(done).toBe(true);
  });

  it("waits for a task that starts after it last looked", async () => {
    let done = false;
    const outcome = render();
    setTimeout(() => pendingTask(new Promise<void>((r) => setTimeout(r, 20)).then(() => void (done = true))), 0);
    expect((await outcome).ok).toBe(true);
    expect(done).toBe(true);
  });

  it("ignores pending-task events without a promise", async () => {
    const outcome = render();
    dispatchEvent(new Event("pending-task"));
    dispatchEvent(Object.assign(new Event("pending-task"), { complete: 42 }));
    expect((await outcome).ok).toBe(true);
  });

  it("fails when a pending task rejects", async () => {
    const outcome = render();
    pendingTask(Promise.reject(new Error("network down")));
    pendingTask(Promise.reject("plain reason"));
    const { ok, errors } = await outcome;
    expect(ok).toBe(false);
    expect(errors[0]).toBe("A pending task failed: network down");
  });

  it("fails when the page does not finish in time", async () => {
    const outcome = render(30);
    pendingTask(new Promise(() => {}));
    expect(await outcome).toEqual({
      ok: false,
      errors: ["The page did not finish rendering within 30 ms (1 pending tasks)"],
      warnings: [],
    });
  });
});

describe("errors", () => {
  it("records an error with the path of the element, through shadow roots, and the stack", async () => {
    const host = document.createElement("div");
    host.id = "app";
    document.body.append(host);
    const section = document.createElement("section");
    const span = document.createElement("span");
    section.append(span);
    host.attachShadow({ mode: "open" }).append(section);
    const outcome = render();
    const error = new Error("boom");
    dispatchEvent(Object.assign(new ErrorEvent("error", { error, message: "boom" }), { earkeepElement: span }));
    const { ok, errors } = await outcome;
    expect(ok).toBe(false);
    expect(errors[0]).toMatch(/^boom in html > body > div#app > section > span\n/);
    expect(errors[0]).toContain(error.stack!.split("\n")[0]);
  });

  it("records an error without an element or a stack", async () => {
    const outcome = render();
    dispatchEvent(new ErrorEvent("error", { error: "just text", message: "just text" }));
    expect((await outcome).errors).toEqual(["just text"]);
  });

  it("ignores error events of resources that failed to load", async () => {
    const outcome = render();
    dispatchEvent(new Event("error"));
    expect((await outcome).ok).toBe(true);
  });

  it("records unhandled rejections", async () => {
    const outcome = render();
    dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("lost") }));
    dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: 7 }));
    expect((await outcome).errors).toEqual(["Unhandled rejection: lost", "Unhandled rejection: 7"]);
  });
});

describe("stand-ins for APIs the renderer lacks", () => {
  it("keeps the APIs the browser has", async () => {
    const { matchMedia, localStorage } = window;
    expect((await render()).warnings).toEqual([]);
    expect(window.matchMedia).toBe(matchMedia);
    expect(window.localStorage).toBe(localStorage);
  });

  it("installs stand-ins that warn once each, naming the element that used them", async () => {
    for (const name of [
      "IntersectionObserver",
      "ResizeObserver",
      "matchMedia",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "localStorage",
      "Notification",
    ])
      remove(window, name);
    // sessionStorage throws, as it does for an opaque origin.
    const own = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    Object.defineProperty(window, "sessionStorage", {
      get: () => {
        throw new DOMException("denied", "SecurityError");
      },
      configurable: true,
    });
    restores.push(() =>
      own ? Object.defineProperty(window, "sessionStorage", own) : delete (w as Record<string, unknown>).sessionStorage,
    );
    remove(navigator, "clipboard");
    remove(navigator, "geolocation");
    remove(HTMLCanvasElement.prototype, "getContext");

    const outcome = render();
    const el = document.createElement("x-widget");
    document.body.append(el);
    w.__earkeepCurrent = el;

    const io = new (w.IntersectionObserver as typeof IntersectionObserver)(() => {});
    io.observe(el);
    io.unobserve(el);
    expect(io.takeRecords()).toEqual([]);
    io.disconnect();
    new (w.ResizeObserver as typeof ResizeObserver)(() => {});
    new (w.ResizeObserver as typeof ResizeObserver)(() => {});
    w.__earkeepCurrent = null;

    const mq = window.matchMedia("(min-width: 600px)");
    expect(mq.matches).toBe(false);
    expect(mq.media).toBe("(min-width: 600px)");
    expect(mq.dispatchEvent(new Event("change"))).toBe(false);
    mq.addListener(() => {});
    mq.removeListener(() => {});
    mq.addEventListener("change", () => {});
    mq.removeEventListener("change", () => {});
    expect(requestAnimationFrame(() => {})).toBe(0);
    cancelAnimationFrame(0);

    const storage = window.localStorage;
    storage.setItem("a", "1");
    storage.setItem("b", "2");
    expect(storage.getItem("a")).toBe("1");
    expect(storage.getItem("missing")).toBeNull();
    expect(storage.length).toBe(2);
    expect(storage.key(1)).toBe("b");
    expect(storage.key(5)).toBeNull();
    storage.removeItem("a");
    expect(storage.length).toBe(1);
    storage.clear();
    expect(storage.length).toBe(0);
    window.sessionStorage.getItem("x");

    expect(document.createElement("canvas").getContext("2d")).toBeNull();

    await expect(navigator.clipboard.readText()).rejects.toMatchObject({ name: "NotAllowedError" });
    await expect(navigator.clipboard.writeText("x")).rejects.toMatchObject({ name: "NotAllowedError" });
    await expect(navigator.clipboard.read()).rejects.toMatchObject({ name: "NotAllowedError" });
    await expect(navigator.clipboard.write([])).rejects.toMatchObject({ name: "NotAllowedError" });

    const geoErrors: unknown[] = [];
    navigator.geolocation.getCurrentPosition(
      () => {},
      (e) => geoErrors.push(e.code),
    );
    navigator.geolocation.getCurrentPosition(() => {});
    expect(
      navigator.geolocation.watchPosition(
        () => {},
        (e) => geoErrors.push(e.code),
      ),
    ).toBe(0);
    navigator.geolocation.clearWatch(0);
    expect(geoErrors).toEqual([1, 1]);

    const N = w.Notification as typeof Notification;
    expect(N.permission).toBe("denied");
    expect(await N.requestPermission()).toBe("denied");
    expect(() => new N("hi")).toThrow(/not allowed during a server render/);

    const { ok, warnings } = await outcome;
    expect(ok).toBe(true);
    expect(warnings).toEqual([
      "IntersectionObserver is not available in the server render; it never calls back (used by html > body > x-widget)",
      "ResizeObserver is not available in the server render; it never calls back (used by html > body > x-widget)",
      "matchMedia() is not available in the server render; no query matches",
      "requestAnimationFrame() is not available in the server render; it never calls back",
      "localStorage is not available in the server render; it is empty and in memory",
      "sessionStorage is not available in the server render; it is empty and in memory",
      "canvas.getContext() is not available in the server render; it returns null",
      "navigator.clipboard is not available in the server render; it is denied, as when permission is refused",
      "navigator.geolocation is not available in the server render; it is denied, as when permission is refused",
      "Notification is not available in the server render; it is denied",
    ]);
  });
});

describe("reading results back from the page", () => {
  it("reports render hooks that did not run, and otherwise their outcome", async () => {
    delete w.__earkeepRender;
    expect(renderOutcome()).toEqual({ ok: false, errors: ["The render hooks did not run"], warnings: [] });
    installRenderHooks(2000);
    expect(await renderOutcome()).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it("reads the state of a single gallery story", () => {
    expect(storyState()).toBeUndefined();
    document.documentElement.dataset.earkeepStory = "ready";
    restores.push(() => delete document.documentElement.dataset.earkeepStory);
    expect(storyState()).toBe("ready");
  });
});

describe("serializing the document", () => {
  it("writes elements, attributes, text, comments, void and raw-text elements", () => {
    document.documentElement.setAttribute("data-earkeep-render", "");
    restores.push(() => document.documentElement.removeAttribute("data-earkeep-render"));
    document.body.innerHTML = `<main id="m" hidden title="a &quot;b&quot; &amp; c"><p>1 &lt; 2 &amp; 3 &gt; 0 x</p><!-- note --><br><input value="v"><style>a > b { color: red }</style><template><i>inside</i></template><div class="gone">x</div></main>`;
    const html = serializeDocument([".gone"]);
    expect(html.startsWith("<!DOCTYPE html><html")).toBe(true);
    expect(html).not.toContain("data-earkeep-render");
    expect(html).toContain(`<main id="m" hidden title="a &quot;b&quot; &amp;&nbsp;c">`);
    expect(html).toContain('<p>1 &lt; 2 &amp; 3 &gt; 0&nbsp;x</p><!-- note --><br><input value="v"><style>a > b { color: red }</style>');
    expect(html).toContain("<template><i>inside</i></template>");
    expect(html).not.toContain("gone");
  });

  it("leaves out nodes that are neither elements, text nor comments", () => {
    document.body.innerHTML = "<p>kept</p>";
    document.body.append(document.createProcessingInstruction("earkeep", "skipped"));
    const html = serializeDocument([]);
    expect(html).toContain("<p>kept</p>");
    expect(html).not.toContain("skipped");
  });

  it("writes a shadow root of a browser without adopted stylesheets", () => {
    const host = document.createElement("x-plain-root");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = "<b>inside</b>";
    Object.defineProperty(root, "adoptedStyleSheets", { value: undefined });
    document.body.replaceChildren(host);
    expect(serializeDocument([])).toContain('<x-plain-root><template shadowrootmode="open"><b>inside</b></template></x-plain-root>');
  });

  it("writes shadow roots as declarative shadow DOM with their adopted styles", () => {
    const open = document.createElement("x-open");
    const root = open.attachShadow({ mode: "open", delegatesFocus: true });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("b { color: red; } i { color: blue; }");
    root.adoptedStyleSheets = [sheet];
    root.innerHTML = "<b>bold</b>";
    const closed = document.createElement("x-closed");
    const hidden = closed.attachShadow({ mode: "closed" });
    hidden.innerHTML = "<i>secret</i>";
    (closed as unknown as Record<symbol, ShadowRoot>)[Symbol.for("earkeep.shadowRoot")] = hidden;
    document.body.append(open, closed);
    const html = serializeDocument([]);
    // happy-dom does not implement delegatesFocus.
    const delegates = root.delegatesFocus ? " shadowrootdelegatesfocus" : "";
    expect(html).toContain(
      `<x-open><template shadowrootmode="open"${delegates}><style data-earkeep-style>b { color: red; }\ni { color: blue; }</style><b>bold</b></template></x-open>`,
    );
    expect(html).toContain(`<x-closed><template shadowrootmode="closed"><i>secret</i></template></x-closed>`);
  });
});
