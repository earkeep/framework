/** Rules of the server render that no other test file names: SSR-12 and SSR-23, asserted on rendered output. */
import { describe, it, expect } from "vitest";
import { build } from "vite";
import { runInNewContext } from "node:vm";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { html, render } from "../../src/template.ts";
import { createRenderer } from "../../src/ssr/render.ts";
import { customElements } from "../../src/ssr/install.ts";
import { HTMLElement } from "../../src/ssr/dom/nodes.ts";
import { isServerRender } from "../../src/server_render.ts";
import earkeep from "../../src/vite/index.ts";
import { defineTables } from "../../src/resume/wire.ts";
import { body, define, resumed } from "./resume_fixtures.ts";

/** Every start tag of a page: its tag name and the attributes it carries, as written. */
const startTags = (html: string) => [...html.matchAll(/<([a-z][\w-]*)((?:\s+[^\s>=]+(?:="[^"]*")?)*)\s*>/g)].map((m) => [m[1], m[2]]);

describe("a resumable render", () => {
  // The doc's example hosts: a text, an attribute, a conditional, a repeat, an event and a shadow root among them.
  const markup = "<ek-hello></ek-hello><ek-link></ek-link><ek-panel></ek-panel><ek-files-list></ek-files-list><ek-pin></ek-pin>";

  it("writes no comment marker and no attribute of the framework's on a node, where a render without resume writes markers (SSR-23)", async () => {
    const result = await resumed(markup);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const page = body(result.html);
    expect(page).not.toContain("<!--");
    // The scripts the writer adds carry their type and nothing else.
    expect(
      startTags(page)
        .filter(([tag]) => tag === "script")
        .every(([, attrs]) => attrs === ' type="application/earkeep+json"'),
    ).toBe(true);
    // Each other element has only the attributes its template wrote.
    expect(startTags(page).filter(([tag]) => tag !== "script")).toEqual([
      ["ek-hello", ""],
      ["p", ""],
      ["ek-link", ""],
      ["a", ' class="link" href="/docs"'],
      ["ek-panel", ""],
      ["section", ""],
      ["div", ' class="panel"'],
      ["ek-files-list", ""],
      ["ul", ""],
      ["li", ""],
      ["li", ""],
      ["ek-pin", ""],
      ["form", ""],
      ["button", ""],
    ]);

    // The same hosts without the option: the markers of SSR-7, the default.
    const plain = await createRenderer().render({ url: "https://app.test/", html: `<!doctype html><html><body>${markup}</body></html>` });
    expect(plain.errors).toEqual([]);
    expect(body(plain.html)).toContain("<!--[-->");
  });

  it('writes the two attributes it names and no other: data-earkeep-style on an adopted sheet\'s style, wake="load" on a host it cannot describe (SSR-23)', async () => {
    const card = await resumed("<ek-card>Light text</ek-card>");
    expect(card.errors).toEqual([]);
    const shadow = body(card.html);
    expect(shadow).not.toContain("<!--");
    expect(startTags(shadow).filter(([tag]) => tag !== "script")).toEqual([
      ["ek-card", ""],
      ["template", ' shadowrootmode="open"'],
      ["style", " data-earkeep-style"],
      ["h3", ""],
      ["slot", ""],
    ]);

    // A host whose tag the build does not list: drawn again by the browser, and told to wake as the page loads.
    define("ek-unlisted", () => html`<p>${"x"}</p>`);
    const none = defineTables({ v: 7, tags: [], names: [], overlays: [], branches: [] });
    const stale = await resumed("<ek-unlisted></ek-unlisted>", { tables: none });
    expect(stale.errors).toEqual([]);
    const staleBody = body(stale.html);
    expect(staleBody).not.toContain("<!--");
    expect(startTags(staleBody).filter(([tag]) => tag !== "script")).toEqual([
      ["ek-unlisted", ' wake="load"'],
      ["p", ""],
    ]);
  });
});

describe("isServerRender", () => {
  it("is true for the elements a render draws, from their construction, and false outside it (SSR-12)", async () => {
    const seen: boolean[] = [];
    customElements.define(
      "x-asks-server",
      class extends HTMLElement {
        constructor() {
          super();
          seen.push(isServerRender());
        }
        connectedCallback() {
          this.textContent = `server: ${isServerRender()}`;
        }
      },
    );
    const result = await createRenderer().render({
      url: "https://app.test/",
      html: '<!doctype html><html lang="en"><body><x-asks-server></x-asks-server></body></html>',
    });
    expect(result.errors).toEqual([]);
    expect(result.html).toContain("<x-asks-server>server: true</x-asks-server>");
    expect(seen).toEqual([true]);
    // The mark is taken off before the page is sent: the whole document, its <html> included, says nothing of a render.
    expect(result.html).toMatch(/^<!DOCTYPE html><html lang="en">/i);
    expect(result.html).not.toContain("data-earkeep-render");
    expect(isServerRender()).toBe(false);
  });

  it("is always false in a build with serverRender: false (SSR-12)", async () => {
    const root = mkdtempSync(join(tmpdir(), "earkeep-ssr-flag-"));
    try {
      mkdirSync(join(root, "src"));
      writeFileSync(
        join(root, "src/main.ts"),
        `import { isServerRender } from "@earkeep/framework";\n(globalThis as any).answer = isServerRender();\n`,
      );
      const framework = fileURLToPath(new URL("../../src/", import.meta.url));
      const run = async (serverRender: boolean) => {
        const result = await build({
          root,
          configFile: false,
          logLevel: "silent",
          resolve: { alias: [{ find: /^@earkeep\/framework$/, replacement: `${framework}index.ts` }] },
          plugins: [earkeep({ gallery: false, serverRender })],
          build: { write: false, lib: { entry: join(root, "src/main.ts"), formats: ["iife"], name: "app" } },
        });
        const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
        const code = outputs.map((o) => ("code" in o ? o.code : "")).join("\n");
        // A page the renderer has marked: its document says so.
        const document = { documentElement: { getAttribute: (name: string) => (name === "data-earkeep-render" ? "server" : null) } };
        const context: Record<string, unknown> = { document };
        context.globalThis = context;
        runInNewContext(code, context);
        return context.answer;
      };
      expect(await run(true)).toBe(true);
      expect(await run(false)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("bind in a template the build did not prepare", () => {
  it("is an attribute like any other: the lowering that reads and writes the model needs the Vite plugin (TPL-30)", () => {
    const host = document.createElement("div");
    render(html`<input bind=${"x"} />`, host as never, { host: host as never });
    expect(host.querySelector("input")!.getAttribute("bind")).toBe("x");
  });
});
