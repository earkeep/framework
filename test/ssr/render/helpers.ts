/** The test app's page and a stand-in for its server, for render tests. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Fetcher } from "../../../src/ssr/render.ts";

export const page = readFileSync(join(import.meta.dirname, "../app/index.html"), "utf8");

export const strip = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "");

/** What the app's server answers: /api/items with the session in the first title, after `delay` ms. */
export function api(options: { delay?: (user: string) => number; hits?: Request[]; together?: number } = {}): Fetcher {
  // Held until `together` requests have come, then all answered in one go: their pages then change in one turn.
  const held: (() => void)[] = [];
  return async (request) => {
    if (options.together) {
      await new Promise<void>((r) => {
        held.push(r);
        if (held.length === options.together) for (const release of held.splice(0)) release();
      });
    }
    options.hits?.push(request);
    const url = new URL(request.url);
    if (url.pathname !== "/api/items") return new Response("Not found", { status: 404 });
    const user = /session=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1] ?? "nobody";
    await new Promise((r) => setTimeout(r, options.delay?.(user) ?? 0));
    return Response.json([
      { id: "1", title: `Hello ${user}`, done: false },
      { id: "2", title: "Second", done: true },
    ]);
  };
}

/** The state the render wrote into the page, by token: each is kept under the path of the overlay that holds it. */
export function stateOf(html: string): Record<string, unknown> {
  const state = JSON.parse(/<script type="application\/json" id="earkeep-state">(.*?)<\/script>/.exec(html)![1]) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(state).map(([key, value]) => [key.split("::").pop()!, value]));
}
