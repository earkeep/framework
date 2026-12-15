/** A resumable page cut into chunks (SSR-35): whole hosts in each, and the state of each chunk's models after it (SSR-32). */
import { describe, it, expect } from "vitest";
import { html } from "../../src/template.ts";
import { defineTables } from "../../src/resume/wire.ts";
import { recordOverlayPath } from "../../src/server_protocol.ts";
import { writeState } from "../../src/server_render.ts";
import { createHandler } from "../../src/ssr/handler.ts";
import { createRenderer } from "../../src/ssr/render.ts";
import { define } from "./resume_fixtures.ts";

const tables = defineTables({ v: 1, tags: ["ek-ch-a", "ek-ch-b", "ek-ch-c", "ek-ch-d"], names: [], overlays: ["/a", "/b"], branches: [] });

/** A host that draws its name, notes the overlay it lives under, and writes the state of one model of that overlay. */
function host(tag: string, overlay: string | null) {
  define(tag, (el) => {
    if (overlay) {
      recordOverlayPath(el, overlay);
      // The state of every model is written together, as the overlays do.
      const known = JSON.parse(document.getElementById("earkeep-state")?.textContent ?? "{}");
      writeState({ ...known, [`${overlay}::Model`]: { from: tag } });
    }
    return html`<p>${tag}</p>`;
  });
}
host("ek-ch-a", "/a");
host("ek-ch-b", "/b");
host("ek-ch-c", null);
// A host the build does not list, with a listed one in its shadow root.
define(
  "ek-ch-s",
  () => html`<ek-ch-a></ek-ch-a>`,
  (el) => el.attachShadow({ mode: "open" }),
);
// A model of an overlay no element of the page names.
define("ek-ch-d", () => {
  const known = JSON.parse(document.getElementById("earkeep-state")?.textContent ?? "{}");
  writeState({ ...known, "/lost::Model": { from: "d" } });
  return html`<p>d</p>`;
});

const page = (markup: string, chunks = true) =>
  createRenderer({ resume: { tables, check: true, chunks } }).render({
    url: "https://app.test/",
    html: `<!doctype html><html><body><main><h1>Title</h1></main>${markup}<footer>end</footer></body></html>`,
  });

describe("a page cut into chunks (SSR-32, SSR-35)", () => {
  it("ends a chunk after each child of the body that holds a host, with the state of its models after it", async () => {
    const r = await page("<ek-ch-a></ek-ch-a><ek-ch-b></ek-ch-b>");
    expect(r.errors).toEqual([]);
    expect(r.chunks).toHaveLength(2);
    const [first, second] = r.chunks!;
    // The first chunk starts the page and holds the first host (its script is the host's last child) and its state.
    expect(first).toMatch(
      /^<!DOCTYPE html>.*<h1>Title<\/h1>.*<ek-ch-a><p>ek-ch-a<\/p><script type="application\/earkeep\+json">.*<\/script><\/ek-ch-a>/is,
    );
    expect(first).toContain('<script type="application/json" id="earkeep-state">');
    expect(first).not.toContain("ek-ch-b");
    // The second one holds the next host, its state under the next id, and the end of the page.
    expect(second).toMatch(/^<ek-ch-b>.*<\/ek-ch-b><script type="application\/json" id="earkeep-state-2">.*<\/script><footer>/s);
    expect(second).toContain("<footer>end</footer>");
    expect(first.match(/"\/a::Model"/g)).toHaveLength(1);
    expect(first).not.toContain("/b::Model");
    expect(second).toContain('"/b::Model":{"from":"ek-ch-b"}');
    expect(second).not.toContain("/a::Model");
    // Joined they are the page, without a trace of the cuts.
    expect(r.html).toBe(r.chunks!.join(""));
    expect(r.html).not.toContain("earkeep-chunk");
  });

  it("numbers the state scripts of the chunks that hold state, whichever chunk is first, and a state of no overlay on the page to the first", async () => {
    const r = await page("<ek-ch-c></ek-ch-c><ek-ch-b></ek-ch-b>");
    expect(r.errors).toEqual([]);
    expect(r.chunks).toHaveLength(2);
    expect(r.chunks![0]).not.toContain("earkeep-state");
    // Numbered by the chunks that hold state, one after the other.
    expect(r.chunks![1]).toContain('id="earkeep-state"');
    expect(r.chunks![1]).not.toContain("earkeep-state-2");
  });

  it("keeps the state of an overlay no chunk holds with the first chunk", async () => {
    const r = await page("<ek-ch-c></ek-ch-c><ek-ch-d></ek-ch-d>");
    expect(r.chunks![0]).toContain('"/lost::Model"');
  });

  it("ends a chunk after an element whose shadow root holds a host, and takes the overlays in it", async () => {
    const r = await page("<ek-ch-s></ek-ch-s><ek-ch-b></ek-ch-b>");
    expect(r.errors).toEqual([]);
    expect(r.chunks).toHaveLength(2);
    expect(r.chunks![0]).toContain('"/a::Model"');
    expect(r.chunks![1]).toContain('"/b::Model"');
  });

  it("finds a host inside the element it is wrapped in, and the text between the page's elements", async () => {
    const r = await page("\n<div><ek-ch-a></ek-ch-a></div>\n<ek-ch-b></ek-ch-b>");
    expect(r.errors).toEqual([]);
    expect(r.chunks).toHaveLength(2);
    expect(r.chunks![0]).toContain("</div><script");
    expect(r.chunks![0]).toContain('"/a::Model"');
    expect(r.chunks![1]).toMatch(/^\n<ek-ch-b>/);
  });

  it("cuts only where it put a cut, whatever the page's own text says", async () => {
    const r = await page('<script>var s = "<!--earkeep-chunk-->"</script><ek-ch-a></ek-ch-a><ek-ch-b></ek-ch-b>');
    expect(r.chunks).toHaveLength(2);
    expect(r.html).toContain('var s = "<!--earkeep-chunk-->"');
  });

  it("leaves a state script that is not JSON where it is", async () => {
    const r = await page('<script id="earkeep-state">nope</script><ek-ch-c></ek-ch-c><ek-ch-c></ek-ch-c>');
    expect(r.ok).toBe(true);
    expect(r.chunks).toHaveLength(2);
  });

  it("is one chunk, with its state where it was, when no host has a script", async () => {
    const none = await page("<p>no host</p>");
    expect(none.chunks).toEqual([expect.stringContaining("no host")]);
  });

  it("has no chunks unless it is asked for", async () => {
    const r = await page("<ek-ch-a></ek-ch-a>", false);
    expect(r.chunks).toBeUndefined();
  });

  it("is sent a chunk at a time by the handler", async () => {
    const renderer = createRenderer({ resume: { tables, chunks: true } });
    const upstream = (request: Request) =>
      Promise.resolve(
        new Response(`<!doctype html><html><body><ek-ch-a></ek-ch-a><ek-ch-b></ek-ch-b></body></html>`, {
          headers: { "content-type": "text/html" },
        }),
      );
    const response = await createHandler({ renderer, upstream })(new Request("https://app.test/"));
    const reader = response.body!.getReader();
    const parts: string[] = [];
    for (let r = await reader.read(); !r.done; r = await reader.read()) parts.push(new TextDecoder().decode(r.value));
    expect(parts).toHaveLength(2);
    expect(parts.join("")).toContain("</ek-ch-b>");
  });
});
