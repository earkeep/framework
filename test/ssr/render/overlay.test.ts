/** A view that provides its own services: the server render waits for its overlay and lists the chunks it loaded. */
import { describe, it, expect } from "vitest";
import { createRenderer } from "../../../src/ssr/render.ts";
import { chunksFrom } from "../../../src/ssr/manifest.ts";
import { build, strip } from "./helpers.ts";
import "../app/src/cellar_view.ts";

const page = '<!DOCTYPE html><html lang="en"><head></head><body><x-cellar></x-cellar></body></html>';

describe("a view with an overlay in a server render", () => {
  it("waits for its services file, then writes the view, not the loading content (SSR-4)", async () => {
    const result = await createRenderer({ build }).render({ url: "https://app.test/", html: page });
    expect(result.errors).toEqual([]);
    expect(strip(result.html)).toContain('<p class="cellar">from the cellar</p>');
    expect(result.html).not.toContain("loading");
  });

  it("preloads the chunks of the services files the page drew, as the manifest names them", async () => {
    const seen: string[] = [];
    const chunks = chunksFrom(
      { "src/cellar.services.ts": { file: "assets/cellar.js", imports: ["shared.js"] }, "shared.js": { file: "assets/shared.js" } },
      "/app/",
    );
    const renderer = createRenderer({ build, chunks: (file) => (seen.push(file), chunks(file)) });
    const result = await renderer.render({ url: "https://app.test/", html: page });
    expect(seen).toEqual(["src/cellar.services.ts"]);
    expect(result.preload).toEqual([
      { url: "/app/assets/cellar.js", as: "script" },
      { url: "/app/assets/shared.js", as: "script" },
    ]);
  });
});

describe("chunksFrom", () => {
  it("lists a module's chunk and the chunks it imports once each, and nothing for a module it does not know", () => {
    const manifest = { a: { file: "a.js", imports: ["b", "c"] }, b: { file: "b.js", imports: ["a", "c"] }, c: { file: "c.js" } };
    expect(chunksFrom(manifest)("a")).toEqual(["/a.js", "/b.js", "/c.js"]);
    expect(chunksFrom(manifest)("zzz")).toEqual([]);
  });
});
