/** A view whose model is a pending answer: the server render waits for it (the async-inject prototype). */
import { describe, it, expect } from "vitest";
import { InjectEvent } from "@earkeep/framework/di";
import { createRenderer } from "../../../src/ssr/render.ts";
import { build, strip } from "./helpers.ts";
import { AsyncLate, type AsyncLateViewModel as Late } from "../app/src/async_late.ts";

// The plugin's token for the view, found by its META symbol (not exported).
const meta = Object.getOwnPropertySymbols(AsyncLate).map((k) => (AsyncLate as unknown as Record<symbol, { token?: string }>)[k]);
const token = meta.find((m) => m?.token)!.token!;
const page = '<!DOCTYPE html><html lang="en"><head></head><body><x-async-late></x-async-late></body></html>';

function render(answer: () => Promise<Late>) {
  const renderer = createRenderer({
    build,
    setup({ document }) {
      document.body!.addEventListener(InjectEvent.type, (e) => {
        const event = e as InjectEvent<Late>;
        if (event.token !== token) return;
        event.answer(answer());
        event.stopPropagation();
      });
    },
  });
  return renderer.render({ url: "https://app.test/", html: page });
}

describe("a pending answer in a server render", () => {
  it("waits for it, then writes the view, not the loading content (SSR-4)", async () => {
    const result = await render(() => new Promise((r) => setTimeout(() => r({ label: "after 50 ms", count: 0, inc() {} }), 50)));
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    const html = strip(result.html);
    expect(html).toContain('<p class="late">after 50 ms</p>');
    expect(html).not.toContain("loading");
  });

  it("writes the markup the client resumes in the framework's browser test (async_inject.browser.test.ts)", async () => {
    const result = await render(() => Promise.resolve({ label: "from the server", count: 0, inc() {} }));
    expect(result.html).toMatch(
      /<x-async-late><p class="late">from the server<\/p><button>count 0<\/button><script type="application\/earkeep\+json">.*<\/script><\/x-async-late>/,
    );
  });

  it("fails the render when it rejects: the page comes back as it was sent, for the browser to draw", async () => {
    const result = await render(() => Promise.reject(new Error("no such chunk")));
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toContain("no such chunk");
    expect(strip(result.html)).toBe(page);
  });
});
