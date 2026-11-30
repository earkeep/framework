/** A bug in the template scanner fails the build as it is, rather than being reported as a template error. */
import { describe, it, expect, afterAll, vi } from "vitest";
import { build } from "vite";
import { cleanup, viteConfig, writeProject } from "./helpers.ts";

vi.mock("../../src/scan.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/scan.ts")>();
  return {
    ...original,
    scan: (strings: readonly string[]) => {
      if (strings.join("").includes("trip-the-scanner")) throw new TypeError("scanner bug");
      return original.scan(strings);
    },
  };
});

afterAll(cleanup);

describe("a scanner bug", () => {
  it("is rethrown, not turned into a template error", async () => {
    const root = writeProject({
      "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p class="trip-the-scanner">\${vm.text}</p>\`; }
}`,
      "src/HelloApp.container.ts": `export {};`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "hello"; }`,
    });
    await expect(build({ ...viteConfig(root), build: { write: false } })).rejects.toThrow(/scanner bug/);
  });
});
