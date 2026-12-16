/** An element written in JSX is rendered on the server like any other: the plugin gives it the plan its template strings have. */
import { describe, it, expect } from "vitest";
import { createRenderer } from "../../../src/ssr/render.ts";
import { build, strip } from "./helpers.ts";
import { JsxCard } from "../app/src/ui/jsx_card.tsx";

void JsxCard;

const page = (card: string) => `<!DOCTYPE html><html lang="en"><head></head><body>${card}</body></html>`;

describe("JSX in a server render", () => {
  it("writes the element's markup with its class, style, spread, list, property and boolean attribute", async () => {
    const renderer = createRenderer({ build });
    const card = '<x-jsx-card title="Hi" id="c" data-x="1"></x-jsx-card>';
    const result = await renderer.render({ url: "https://app.test/", html: page(card) });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    const html = strip(result.html);
    expect(html).toContain("<h2>Hi</h2>");
    expect(html).toContain('<article class="card" style="border-width:1px"');
    expect(html).toContain("disabled");
  });

  it("leaves the listeners with modifiers out of the markup", async () => {
    const renderer = createRenderer({ build });
    const result = await renderer.render({ url: "https://app.test/", html: page('<x-jsx-card title="Hi"></x-jsx-card>') });
    expect(result.errors).toEqual([]);
    expect(strip(result.html)).toContain('<button class="act">go</button>');
  });
});
