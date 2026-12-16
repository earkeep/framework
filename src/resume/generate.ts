import { fnv1a, type BuildTables } from "./wire.ts";

/** What the plugin generates for resumable pages: the tables the server and the browser share, and the browser's runtime entry. */

/** One element the browser may have to load when a host wakes. */
export interface ResumeElement {
  tag: string;
  /** The module that defines the element. */
  file: string;
  /** The modules its overlay loads, which load with it. */
  services: string[];
}

/** The tables for a set of elements: tags in alphabetical order (so the order never depends on file scanning), and a build id
 * that is the same wherever the same components are built and changes when a tag or a component's shape does. `shape` holds
 * what else makes a host's script stale (class, kind, view model, props). */
export function resumeTables(elements: ResumeElement[], shape: unknown): BuildTables {
  const tags = [...new Set(elements.map((e) => e.tag))].sort();
  return { v: fnv1a(JSON.stringify([tags, shape])), tags };
}

/** The module the server imports for its half of the tables (`virtual:earkeep/resume-tables`). */
export function resumeTablesModule(tables: BuildTables): string {
  return `export const tables = ${JSON.stringify(tables)};\n`;
}

/** The browser's runtime entry (`virtual:earkeep/resume`): configures resuming with the tables and a loader for each
 * element, and exports `wake`. Nothing else loads before a wake. `root` is the root element, loaded when the server did not draw it
 * (a page that was not server rendered, whose root the app appends itself). */
export function resumeModule(
  tablesId: string,
  internal: string,
  elements: ResumeElement[],
  root: string | null,
  /** The registry's id, when every element is defined up front (lazy elements off): a client-only page has nothing else to define them. */
  registry: string | null = null,
): string {
  const seen = new Set<string>();
  const loaders = elements
    .filter((e) => !seen.has(e.tag) && seen.add(e.tag))
    .sort((a, b) => (a.tag < b.tag ? -1 : 1))
    .map((e) => {
      const load = `import(${JSON.stringify(e.file)})`;
      // A failing service is the overlay's to report, not the loader's.
      const services = e.services.map((f) => `import(${JSON.stringify(f)}).catch(() => {})`);
      return `  ${JSON.stringify(e.tag)}: () => ${services.length ? `Promise.all([${load}, ${services.join(", ")}]).then(([m]) => m)` : load},`;
    });
  return [
    `import { __ekRegistry } from ${JSON.stringify(internal)};`,
    `import { configureResume, wake } from "@earkeep/framework/resume";`,
    `import { tables } from ${JSON.stringify(tablesId)};`,
    `const loaders = {\n${loaders.join("\n")}\n};`,
    // Elements define themselves once the registry is ready; it holds none here, each is defined by its own module.
    `__ekRegistry({ components: [] });`,
    `configureResume({ tables, load: (tag) => loaders[tag]?.() });`,
    // The root is loaded unless the server drew it: a page whose root the app's own code appends, or whose HTML holds it empty.
    ...(root
      ? [
          `const root = document.querySelector(${JSON.stringify(root)});`,
          `if (!root || (!root.shadowRoot && !root.children.length && !root.textContent.trim())) loaders[${JSON.stringify(root)}]();`,
        ]
      : []),
    // After resuming is configured: defining an element renders it, and a render before that would not adopt the server's drawing.
    ...(registry ? [`import(${JSON.stringify(registry)});`] : []),
    `export { wake };`,
  ].join("\n");
}
