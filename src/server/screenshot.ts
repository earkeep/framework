/** `earkeep screenshot`: render one gallery story headlessly into a PNG, through the project's Vite dev server. */
import { mkdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { chrome } from "./chrome.ts";
import { storyState } from "./story_state.ts";

export interface ScreenshotOptions {
  /** "<title>/<story>", e.g. "Components/Todo list/WithItems". */
  story: string;
  /** Picks, e.g. { theme: "dark" }. */
  picks: Record<string, string>;
  /** Default .earkeep/screenshots/<story>.png. */
  out?: string;
  /** Window width, default 1280. */
  width?: number;
  /** The project, default the current directory. */
  root: string;
}

export async function screenshot(options: ScreenshotOptions): Promise<string> {
  const { createServer } = await import("vite");
  const server = await createServer({ root: options.root, logLevel: "error", server: { port: 0, host: "127.0.0.1", hmr: false } });
  // The machine's shared Chrome: a screenshot opens a tab in it instead of starting a browser.
  const browser = await chrome();
  try {
    await server.listen();
    const plugin = server.config.plugins.find((p) => p.name === "earkeep") as { api?: { gallery: { route: string } | null } } | undefined;
    const route = plugin?.api?.gallery?.route;
    if (!route) throw new Error("The earkeep Vite plugin with the gallery is not in this project's Vite config.");
    const address = server.httpServer!.address();
    const port = (address as AddressInfo).port;
    const params = new URLSearchParams({ story: options.story, ...options.picks });
    const page = await browser.newPage({ viewport: { width: options.width ?? 1280, height: 800 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}${route}?${params}`);
    await page.waitForFunction(storyState, null, { timeout: 30_000 });
    if ((await page.evaluate(storyState)) !== "ready") {
      throw new Error(
        `Could not render ${options.story}: ${(await page.textContent("body"))!.trim()}${errors.length ? `\n${errors.join("\n")}` : ""}`,
      );
    }
    const slug = options.story
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase();
    const suffix = Object.entries(options.picks)
      .map(([k, v]) => `-${k}-${v}`)
      .join("");
    const out = resolve(options.root, options.out ?? `.earkeep/screenshots/${slug}${suffix}.png`);
    mkdirSync(dirname(out), { recursive: true });
    await page.locator(".ek-alone").screenshot({ path: out });
    return out;
  } finally {
    await browser.close();
    await server.close();
  }
}
