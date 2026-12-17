/** What npm ships: the build (scripts/build.ts) compiles src/ to dist/, which an installed copy runs (Node strips no types
 * under node_modules), so every entry the published manifest names must exist and the commands must start. */
import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { publishedExports } from "../../scripts/build.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

describe("the published package", () => {
  beforeAll(() => {
    execFileSync(process.execPath, ["scripts/build.ts"], { cwd: root, stdio: "pipe" });
  }, 120_000);

  it("has a JavaScript file and declarations for every export", () => {
    const published = publishedExports(manifest.exports);
    expect(Object.keys(published)).toEqual(Object.keys(manifest.exports));
    for (const entry of Object.values(published)) {
      expect(existsSync(join(root, entry.default)), entry.default).toBe(true);
      expect(existsSync(join(root, entry.types)), entry.types).toBe(true);
    }
  });

  it("is committed pointing at the sources, never at dist/ (a pack repoints it only while it runs)", () => {
    for (const file of Object.values(manifest.exports as Record<string, string>)) expect(file).toMatch(/^\.\/src\//);
    for (const file of Object.values(manifest.bin as Record<string, string>)) expect(file).toMatch(/^(\.\/)?bin\//);
  });

  it("imports no TypeScript file at run time", () => {
    const vite = readFileSync(join(root, "dist/vite/index.js"), "utf8");
    expect(vite).toContain("testing_setup${extname(import.meta.url)}");
    expect(existsSync(join(root, "dist/testing_setup.js"))).toBe(true);
    expect(readFileSync(join(root, "dist/cli.js"), "utf8")).toContain('import("./server/screenshot.js")');
  });

  it("ships the commands, the browser server and the ambient declarations", () => {
    for (const name of ["earkeep.js", "earkeep_ssr.js"]) {
      expect(readFileSync(join(root, "dist/bin", name), "utf8")).not.toContain("/src/");
      expect(statSync(join(root, "dist/bin", name)).mode & 0o111).not.toBe(0);
    }
    expect(existsSync(join(root, "bin/chrome_server.js"))).toBe(true);
    expect(existsSync(join(root, "dist/virtual.d.ts"))).toBe(true);
    // Kept references to it point at the shipped copy, not into src/.
    expect(readFileSync(join(root, "dist/testing.d.ts"), "utf8")).toMatch(
      /^\/\/\/ <reference path="\.\/virtual\.d\.ts" preserve="true" \/>/,
    );
    expect(manifest.files).toEqual(expect.arrayContaining(["dist", "bin/chrome_server.js", "docs", "skills"]));
  });

  it("ships every stylesheet and script its docs pages load", () => {
    const shipped = (name: string) => existsSync(join(root, "docs", name)) && !/\.(ts|json)$/.test(name);
    for (const page of readdirSync(join(root, "docs")).filter((f) => f.endsWith(".html"))) {
      const html = readFileSync(join(root, "docs", page), "utf8");
      for (const [, name] of html.matchAll(/<(?:link[^>]*href|script[^>]*src)="([^"#:?]+)"/g))
        expect(shipped(name!), `${page}: ${name}`).toBe(true);
    }
    expect(manifest.files).toEqual(expect.arrayContaining(["!docs/*.ts", "!docs/*.json"]));
  });

  it("starts both commands from the build", () => {
    const run = (name: string) => execFileSync(process.execPath, [join(root, "dist/bin", name), "--help"], { encoding: "utf8" });
    expect(run("earkeep.js")).toContain("earkeep screenshot");
    expect(run("earkeep_ssr.js")).toContain("earkeep-ssr render");
  });
});
