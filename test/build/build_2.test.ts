import { describe, it, expect, afterAll } from "vitest";
import { buildProject } from "./build_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("a project that builds", () => {
  it("adds the script that defines every element to index.html, though nothing imports them (BLD-1)", async () => {
    const { html, code } = await buildProject({
      "src/HelloApp.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p><x-orphan></x-orphan>\`; }
}`,
      "src/ui/Orphan.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Orphan extends UIElement<{}> { render() { return html\`<i>orphan</i>\`; } }`,
    });
    expect(html).toMatch(/<script type="module"[^>]*src="[^"]+\.js"/);
    expect(code).toContain("x-hello-app");
    expect(code).toContain("<i>orphan</i>");
  });

  it("keeps tag names in a minified build (EL-7)", async () => {
    const { code } = await buildProject({}, { minify: true });
    expect(code).toMatch(/["'`]x-hello-app["'`]/);
  });

  it("does not take classes in stories, tests and testing/ folders for services", async () => {
    await expect(
      buildProject({
        "src/HelloApp.stories.ts": `
import type { HelloAppViewModel } from "./HelloApp";
export class StoryViewModel implements HelloAppViewModel { text = "story"; }`,
        "src/testing/FakeViewModel.ts": `
import type { HelloAppViewModel } from "../HelloApp";
export class FakeViewModel implements HelloAppViewModel { text = "fake"; }`,
        "src/HelloApp.test.ts": `
import type { HelloAppViewModel } from "./HelloApp";
export class TestViewModel implements HelloAppViewModel { text = "test"; }`,
      }),
    ).resolves.toBeDefined();
  });
});
