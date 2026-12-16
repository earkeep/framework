/** The head bootstrap on the server's side (SSR-29 to SSR-31): its size, where the page carries it, and the hash a CSP needs. */
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { bootstrap } from "../../src/resume/bootstrap.ts";
import { bootstrapHash } from "../../src/ssr/csp.ts";
import { createRenderer } from "../../src/ssr/render.ts";
import { defineTables } from "../../src/resume/wire.ts";
import { body, resumed, tables } from "./resume_fixtures.ts";

/** What a build's runtime entry looks like: a hashed file under the assets folder. */
const ENTRY = "/assets/earkeep-runtime-AbCdEf12.js";

describe("the bootstrap", () => {
  it("is at most 2 KB minified (SSR-30)", () => {
    expect(new TextEncoder().encode(bootstrap(ENTRY)).length).toBeLessThanOrEqual(2048);
  });

  it("SSR-30: the base is the bootstrap with no events of the build's own; each one the build binds adds its name and a space", () => {
    const base = new TextEncoder().encode(bootstrap(ENTRY)).length;
    expect(base).toBeLessThanOrEqual(2048);
    const more = bootstrap(ENTRY, ["dblclick", "pick"], []);
    expect(new TextEncoder().encode(more).length).toBe(base + " dblclick".length + " pick".length);
    expect(more).toContain('pointerup dblclick pick".split(" ")');
    expect(bootstrap(ENTRY, [])).toBe(bootstrap(ENTRY));
  });

  it("SSR-30: it listens passively for the build's own events no template binds with .prevent, and not passively for the ten and the rest", () => {
    const listeners: [string, boolean][] = [];
    const bubbling: [string, boolean][] = [];
    const listen = (type: string, _: unknown, options: { capture?: number; passive: boolean }) => {
      // The bubble listener (on the window, and on the document for an event dispatched at it) is what confirms an event reached it: the stop of an
      // awake listener is seen there. It is passive as the capture one is, or it could not prevent.
      if (!options.capture) return void bubbling.push([type, options.passive]);
      expect(options.capture).toBe(1);
      listeners.push([type, options.passive]);
    };
    const document = { readyState: "loading", querySelectorAll: () => [], addEventListener: listen };
    class Observer {
      observe() {}
      disconnect() {}
    }
    const run = (source: string) => {
      listeners.length = 0;
      bubbling.length = 0;
      new Function("document", "MutationObserver", "self", source)(document, Observer, { addEventListener: listen });
      return Object.fromEntries(listeners);
    };
    const heard = run(bootstrap(ENTRY, ["dblclick", "wheel"], ["dblclick"]));
    expect(heard).toMatchObject({ click: false, pointerup: false, dblclick: false, wheel: true });
    // No list of blocking ones: every one of the build's own is (a build that does not say).
    expect(run(bootstrap(ENTRY, ["wheel"]))).toMatchObject({ wheel: false });
    // The window is listened to as the document is (SSR-29): a resize or a keydown of a window listener is heard on either.
    run(bootstrap(ENTRY, ["dblclick"], []));
    expect(listeners.filter(([type]) => type === "dblclick")).toHaveLength(2);
    expect(listeners.filter(([type]) => type === "click")).toHaveLength(2);
    expect(bubbling.filter(([type]) => type === "dblclick")).toHaveLength(2);
    expect(bubbling.filter(([type]) => type === "click")).toEqual([
      ["click", false],
      ["click", false],
    ]);
    expect(bootstrap(ENTRY, ["wheel", "pick"], ["pick"])).toContain('B="pick".split(" ")');
    expect(defineTables({ v: 1, tags: [], events: ["a", "b"] }).blocking).toEqual(["a", "b"]);
    expect(defineTables({ v: 1, tags: [], events: ["a", "b"], blocking: ["b"] }).blocking).toEqual(["b"]);
    expect(() => defineTables({ v: 1, tags: [], events: ["a"], blocking: ['a" b'] })).toThrow(/cannot be listed/);
  });

  it("SSR-30: tables are refused an event name the bootstrap cannot hold", () => {
    expect(() => defineTables({ v: 1, tags: [], events: ['a" b'] })).toThrow(/cannot be listed/);
    expect(defineTables({ v: 1, tags: [], events: ["update:value", "a.b-c_d"] }).events).toEqual(["update:value", "a.b-c_d"]);
    expect(defineTables({ v: 1, tags: [] }).events).toEqual([]);
  });

  it("imports the entry it is given, written so that it cannot end its own script element", () => {
    expect(bootstrap(ENTRY)).toContain(`import("${ENTRY}")`);
    const hostile = bootstrap('/x"</script><script>alert(1)//.js');
    expect(hostile).not.toContain("</script>");
    expect(hostile).toContain("\\u003c/script>");
  });

  it("is the same text for the same entry, so a CSP hash holds for a build", () => {
    expect(bootstrap(ENTRY)).toBe(bootstrap(ENTRY));
    expect(bootstrap(ENTRY)).not.toBe(bootstrap("/other.js"));
  });
});

describe("a page rendered with an entry", () => {
  it("carries the bootstrap as the first child of its head, and hosts and body as before", async () => {
    const result = await resumed("<ek-hello></ek-hello>", { entry: ENTRY });
    expect(result.errors).toEqual([]);
    expect(result.html).toContain(`<head><script>${bootstrap(ENTRY)}</script>`);
    expect(body(result.html)).toBe(
      (await resumed("<ek-hello></ek-hello>")).html.replace(/^[\s\S]*<body>/, "").replace(/<\/body>[\s\S]*$/, ""),
    );
  });

  it("carries none without one", async () => {
    expect((await resumed("<ek-hello></ek-hello>")).html).not.toContain(ENTRY);
  });

  it("puts it before what the page already has in its head", async () => {
    const result = await resumed("<ek-hello></ek-hello>", { entry: ENTRY });
    expect(result.html.indexOf("<script>")).toBeLessThan(result.html.indexOf("<ek-hello"));
  });
});

describe("where the bootstrap goes in the head (SSR-29)", () => {
  const render = (head: string) =>
    createRenderer({ build: { tables, entry: ENTRY }, check: true }).render({
      url: "https://app.test/",
      html: `<!doctype html><html><head>${head}</head><body><ek-hello></ek-hello></body></html>`,
    });

  it("follows the charset, which must stay within the first 1,024 bytes", async () => {
    const { html, errors } = await render('<meta charset="utf-8"><title>Files</title>');
    expect(errors).toEqual([]);
    const charset = html.indexOf('<meta charset="utf-8">');
    expect(charset).toBeGreaterThan(0);
    expect(charset + '<meta charset="utf-8">'.length).toBeLessThan(1024);
    expect(html).toContain(`<meta charset="utf-8"><script>${bootstrap(ENTRY)}</script><title>`);
  });

  it("follows the content security policy that is to cover it, wherever the policy is in the head", async () => {
    const { html } = await render(
      `<meta charset="utf-8"><title>t</title><meta http-equiv="Content-Security-Policy" content="script-src 'self'"><link rel="icon" href="/i.png">`,
    );
    expect(html).toMatch(/<meta http-equiv="Content-Security-Policy"[^>]*><script>/);
    expect(html.indexOf("<script>")).toBeLessThan(html.indexOf('<link rel="icon"'));
  });

  it("follows the older charset, the http-equiv content type", async () => {
    const { html } = await render(
      '<meta name="viewport" content="width=device-width"><meta http-equiv="Content-Type" content="text/html; charset=utf-8"><title>t</title>',
    );
    expect(html).toContain(`charset=utf-8"><script>${bootstrap(ENTRY)}</script><title>`);
  });

  it("is first when the head has neither", async () => {
    expect((await render("<title>t</title>")).html).toContain(`<head><script>${bootstrap(ENTRY)}</script><title>`);
  });
});

describe("a host the writer skips, on a page with an entry", () => {
  it("wakes on load: the page gets the runtime as a module script, and the check passes", async () => {
    const result = await resumed("<ek-hello></ek-hello><ek-table></ek-table>", {
      entry: ENTRY,
      tables: defineTables({ v: 7, tags: ["ek-hello"] }),
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual(["<ek-table> is not resumable: its tag is not in the tag table"]);
    expect(result.html).toContain('<ek-table wake="load">');
    expect(result.html).toContain('{"v":7,"c":-1,"s":-1,"p":[]}');
    expect(result.html).toContain(`<script type="module" src="${ENTRY}"></script></body>`);
  });
});

describe("the CSP hash (SSR-31)", () => {
  it("is the sha256 of the script's text, as a script-src source expression", async () => {
    const expected = createHash("sha256").update(bootstrap(ENTRY)).digest("base64");
    expect(await bootstrapHash(ENTRY, tables)).toBe(`'sha256-${expected}'`);
  });

  it("SSR-31: covers the events of the build: the same for every page of it, and another for another list", async () => {
    const withEvents = defineTables({ v: 7, tags: ["ek-hello"], events: ["dblclick"] });
    const expected = createHash("sha256")
      .update(bootstrap(ENTRY, ["dblclick"]))
      .digest("base64");
    expect(await bootstrapHash(ENTRY, withEvents)).toBe(`'sha256-${expected}'`);
    expect(await bootstrapHash(ENTRY, withEvents)).not.toBe(await bootstrapHash(ENTRY, tables));
    expect(await bootstrapHash(ENTRY, tables)).toBe(await bootstrapHash(ENTRY, tables));
    // Which of them are not passive is part of the text.
    const blocking = defineTables({ v: 7, tags: ["ek-hello"], events: ["dblclick"], blocking: [] });
    expect(await bootstrapHash(ENTRY, blocking)).not.toBe(await bootstrapHash(ENTRY, withEvents));
    const html = (await resumed("<ek-hello></ek-hello>", { entry: ENTRY, tables: withEvents })).html;
    const text = /<head><script>([\s\S]*?)<\/script>/.exec(html)![1];
    expect(await bootstrapHash(ENTRY, withEvents)).toBe(`'sha256-${createHash("sha256").update(text).digest("base64")}'`);
    expect(text).toContain("pointerup dblclick");
  });

  it("is of the text the page carries", async () => {
    const html = (await resumed("<ek-hello></ek-hello>", { entry: ENTRY })).html;
    const text = /<head><script>([\s\S]*?)<\/script>/.exec(html)![1];
    expect(await bootstrapHash(ENTRY, tables)).toBe(`'sha256-${createHash("sha256").update(text).digest("base64")}'`);
  });
});
