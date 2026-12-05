/** `earkeep needs`: what every view needs, derived from its template and the services it provides, printed as the
 * `@container<Provides, Needs>()` that would be correct: the migration's starting point for a view. */
import type { Plugin } from "vite";

export async function needs(root: string): Promise<string> {
  const { resolveConfig } = await import("vite");
  const config = await resolveConfig({ root, logLevel: "error" }, "build");
  const plugin = config.plugins.find((p: Plugin) => p.name === "earkeep") as { api?: { report: () => string } } | undefined;
  if (!plugin?.api) throw new Error("The earkeep Vite plugin is not in this project's Vite config.");
  return plugin.api.report();
}
