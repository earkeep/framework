/**
 * Server rendering in the Vite dev server: pages are rendered in the dev server's own process, from the app's
 * modules as Vite loads them for the server, so hydration mismatches show up while you work.
 *
 *   plugins: [earkeep(), earkeepSsr()]
 */
import type { Plugin } from "vite";
import { install } from "./install.ts";
import { RESUME_DEV_URL, RESUME_TABLES_ID, type BuildTables } from "../server_protocol.ts";
import { createRenderer, type Renderer, type RendererOptions } from "./render.ts";
import { createHandler } from "./handler.ts";
import { toNodeListener } from "./node.ts";

export interface SsrPluginOptions extends Omit<RendererOptions, "build"> {
  /** Modules to load before each render, default the page's own module scripts. */
  entry?: string[];
}

export default function earkeepSsr(options: SsrPluginOptions = {}): Plugin {
  return {
    name: "earkeep-ssr",

    configResolved(config) {
      const earkeep = config.plugins.find((p) => p.name === "earkeep") as { api?: { serverRender?: boolean } } | undefined;
      if (earkeep?.api?.serverRender === false)
        throw new Error("earkeep-ssr: earkeep({ serverRender: false }) leaves server rendering out of the app, so it cannot be rendered.");
    },

    configureServer(server) {
      install();
      let renderer: Renderer | null = null;
      // The page's script tags carry the dev server's base (`/app/src/main.ts`); the modules are known without it.
      const base = server.config.base.replace(/\/$/, "");
      server.middlewares.use((req, res, next) => {
        const url = req.url!;
        if (
          req.method !== "GET" ||
          req.headers["x-earkeep-render"] ||
          !(req.headers.accept ?? "").includes("text/html") ||
          url.startsWith("/@") ||
          url.startsWith("/__")
        )
          return next();
        renderer ??= createRenderer({
          ...options,
          // The tables the plugin generates from the app's elements (BLD-19): asked in each render, so an edit is seen.
          build: async () => {
            const { tables } = (await server.ssrLoadModule(RESUME_TABLES_ID)) as { tables: BuildTables };
            // Under the dev server's base, as the plugin's own script tag is.
            return { tables, entry: base + RESUME_DEV_URL };
          },
          setup: async (page) => {
            // The page's own module scripts, the registry among them; Vite's client is the browser's.
            const entries =
              options.entry ??
              page.document
                .querySelectorAll('script[type="module"][src]')
                .map((s) => s.getAttribute("src")!)
                .map((src) => src.slice(base.length))
                .filter((src) => !src.startsWith("/@vite/"));
            for (const entry of entries) await server.ssrLoadModule(entry);
            await options.setup?.(page);
          },
        });
        // In middleware mode there is no server of its own: the configured port is the best guess.
        const address = server.httpServer?.address();
        const port = typeof address === "object" && address ? address.port : server.config.server.port;
        const handler = createHandler({
          renderer,
          upstream: `http://127.0.0.1:${port}`,
          log: (m, level) => server.config.logger[level](m, { timestamp: true }),
        });
        toNodeListener(handler, (e) => server.config.logger.error(`earkeep-ssr: ${(e as Error).message}`))(req, res);
      });
    },
  };
}
