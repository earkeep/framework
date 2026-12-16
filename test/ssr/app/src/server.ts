/** The test app's server: its API and its pages, rendered. One module for Node, Bun and Workers. */
import { createHandler, createRenderer, type PageSetup } from "@earkeep/framework/ssr";
// What the page loads first in the browser: every element defined, with the wiring its containers need.
import "virtual:earkeep/registry";

/** Told of each page as its render begins: what the leak test holds weakly. */
let watcher: ((page: PageSetup) => void) | null = null;
export function watchPages(watch: (page: PageSetup) => void) {
  watcher = watch;
}

/** /api/items, after a delay that differs by user, so several renders finish out of order. */
async function api(request: Request): Promise<Response> {
  const user = /session=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1] ?? "nobody";
  await new Promise((r) => setTimeout(r, [...user].reduce((n, c) => n + c.charCodeAt(0), 0) % 20));
  return Response.json([
    { id: "1", title: `Hello ${user}`, done: false },
    { id: "2", title: "Second", done: true },
  ]);
}

/** Answers every request: the API, and the client's page, rendered. `resume` is the client build's earkeep-resume.json. */
export function handler(page: string, assets: ((request: Request) => Promise<Response>) | undefined, resume: string) {
  return createHandler({
    renderer: createRenderer({ build: JSON.parse(resume), setup: (p) => watcher?.(p) }),
    upstream: async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/items") return api(request);
      if (assets && url.pathname !== "/" && !url.pathname.startsWith("/u/")) return assets(request);
      return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    },
  });
}

export default {
  fetch: (request: Request, env: { PAGE: string; RESUME: string }) => handler(env.PAGE, undefined, env.RESUME)(request),
};
