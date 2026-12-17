/** What index.html puts in the page (`pageTags` in src/vite/analyze.ts): the custom elements its body holds, found by parsing it (BLD-1). */
import { describe, it, expect } from "vitest";
import { pageTags } from "../../src/vite/analyze.ts";

const tags = (...names: string[]) => names.map((tag) => ({ tag, ancestors: [] as string[] }));
const page = (body: string) => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;

describe("the elements index.html names", () => {
  it("BLD-1: lists the custom elements of the body in document order, each time it appears, with a name in any case", () => {
    expect(pageTags(page(`<x-b></x-b><div><X-A></X-A><x-b></x-b></div><p></p>`))).toEqual(tags("x-b", "x-a", "x-b"));
  });

  it("BLD-1: reads a page that has no body tag or no html around it", () => {
    expect(pageTags(`<x-app></x-app>`)).toEqual(tags("x-app"));
    expect(pageTags(``)).toEqual([]);
  });

  it("BLD-1: leaves out what is not in the page: comments, text of scripts, styles and textareas, attribute values", () => {
    const body = `<!-- <x-comment></x-comment> --><script>"<x-script>"</script><style>x-style { }</style><textarea><x-area></x-area></textarea>
      <div data-x="<x-attr>" title="<x-title></x-title>"></div><x-real></x-real>`;
    expect(pageTags(page(body))).toEqual(tags("x-real"));
  });

  it("BLD-1: is not fooled by a custom element whose name starts with script or template", () => {
    const body = `<template-picker></template-picker><x-app></x-app><template><b></b><x-inert></x-inert></template><script-runner></script-runner>`;
    expect(pageTags(page(body))).toEqual(tags("template-picker", "x-app", "script-runner"));
  });

  it("BLD-1: reads a declarative shadow root, and not a template that only holds markup", () => {
    const body = `<x-host><template shadowrootmode="open"><x-inside></x-inside></template></x-host><template><x-inert></x-inert></template>`;
    expect(pageTags(page(body))).toEqual([
      { tag: "x-host", ancestors: [] },
      { tag: "x-inside", ancestors: ["x-host"] },
    ]);
  });

  it("BLD-1: tells the custom elements around each one, outermost first, even through a plain element (DI-17)", () => {
    const body = `<x-side></x-side><x-app><div><x-side></x-side><x-pane slot="a"></x-pane></div></x-app>`;
    expect(pageTags(page(body))).toEqual([
      { tag: "x-side", ancestors: [] },
      { tag: "x-app", ancestors: [] },
      { tag: "x-side", ancestors: ["x-app"] },
      { tag: "x-pane", ancestors: ["x-app"] },
    ]);
  });

  it("BLD-1: leaves out what a browser never upgrades: elements in an svg (not in its foreignObject), a shadow root template with another mode", () => {
    const body = `<svg><x-in-svg></x-in-svg><foreignObject><x-fo></x-fo></foreignObject></svg><x-h><template shadowrootmode="bogus"><x-bogus></x-bogus></template></x-h>`;
    expect(pageTags(page(body)).map((t) => t.tag)).toEqual(["x-fo", "x-h"]);
  });
});
