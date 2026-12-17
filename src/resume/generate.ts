import { EVENTS, EVENT_NAME, WIRE_FORMAT, fnv1a, type BuildTables } from "./wire.ts";
export { RESUME_DEV_URL, RESUME_FILE, RESUME_TABLES_ID } from "./wire.ts";

/** What the plugin generates for resumable pages: the tables the server and the browser share, and the browser's runtime entry. */

/** One element the browser may have to load when a host wakes. */
export interface ResumeElement {
  tag: string;
  /** The module that defines the element. */
  file: string;
  /** The modules its overlay loads, which load with it. */
  services: string[];
}

/** The tables for a set of elements: tags in alphabetical order, the events the templates `bound` (sorted, the ten left out) and, of
 * those, the ones some template `prevented` (`.prevent`: the bootstrap listens for them without `passive`), and a build id that is the same wherever the same components are built
 * (whatever order the files were found in) and changes when a tag, a component's `shapes` entry (class, kind, view model, props) or the
 * text of a module that defines an element (`sources`) does. An event name the bootstrap cannot be given (it is written into its
 * source) is left out and reported to `warn`: a host that binds it wakes on load (BLD-18). */
export function resumeTables(
  elements: ResumeElement[],
  shapes: unknown[],
  sources: string[],
  bound: Iterable<string> = [],
  prevented: Iterable<string> = [],
  warn: (message: string) => void = () => {},
): BuildTables {
  const tags = [...new Set(elements.map((e) => e.tag))].sort();
  const sorted = (items: unknown[]) => items.map((x) => JSON.stringify(x)).sort();
  // The events the templates bind beyond the ten the bootstrap always hears: it listens for these too (SSR-30).
  const all = [...new Set(bound)].filter((name) => !(EVENTS as readonly string[]).includes(name)).sort();
  const events = all.filter((name) => {
    if (EVENT_NAME.test(name)) return true;
    warn(
      `A template binds @${name}, an event name the head bootstrap cannot listen for (it must match ${EVENT_NAME}): a host that binds it wakes on load (BLD-18).`,
    );
    return false;
  });
  const blocking = events.filter((name) => new Set(prevented).has(name));
  return { v: fnv1a(JSON.stringify([WIRE_FORMAT, tags, sorted(shapes), sorted(sources)])), tags, events, blocking };
}

/** The module the server imports for its half of the tables (`virtual:earkeep/resume-tables`). */
export function resumeTablesModule(tables: BuildTables): string {
  return `export const tables = ${JSON.stringify(tables)};\n`;
}

/** The browser's runtime entry (`virtual:earkeep/resume`): configures resuming with the tables and a loader for each
 * element, and exports `wake`. Nothing else loads before a wake. `roots` are the elements the page itself names (the root first),
 * each loaded when the server did not draw it (a page that was not server rendered, whose root the app appends itself). */
export function resumeModule(
  tablesId: string,
  internal: string,
  elements: ResumeElement[],
  roots: string[],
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
  const R = JSON.stringify(roots);
  return [
    `import { configureResume, wake } from "@earkeep/framework/resume";`,
    `import { tables } from ${JSON.stringify(tablesId)};`,
    `const loaders = {\n${loaders.join("\n")}\n};`,
    // The framework's core is not part of this entry: it loads, and its registry becomes ready (so that modules define their
    // elements as they run), with the first element a wake or the root asks for.
    `let core;`,
    // A core that failed to load is dropped, so the next wake asks again.
    `const ready = () => (core ??= import(${JSON.stringify(internal)}).then((m) => m.__ekRegistry({ components: [] }), (e) => { core = undefined; throw e; }));`,
    `const load = (tag) => loaders[tag] && ready().then(() => loaders[tag]());`,
    // Without a root, a page's own modules define their elements: the core, when it runs, sees this and is ready, so the entry never has
    // to load it. (Not a registry call: that would fetch the core on every page, whatever it holds.)
    // Whichever runs first leaves the other what it needs: the core a function that makes it ready, the entry a flag.
    ...(roots.length
      ? []
      : [
          `{ const f = globalThis[Symbol.for("earkeep.ready")]; typeof f === "function" ? f() : (globalThis[Symbol.for("earkeep.ready")] = true); }`,
        ]),
    `configureResume({ tables, load });`,
    // The root is loaded unless the server drew it: one the app's own code appends, or that the page's HTML holds undrawn. Drawn is
    // what resuming says: the bootstrap's record of the host (0 when it is stale), or, without the bootstrap, a record script as the
    // host's last element, which is where the client reads it.
    ...(roots.length
      ? [
          `const undrawn = (root) => {`,
          `  const known = globalThis[Symbol.for("earkeep.resume")]?.get(root), last = root.lastElementChild;`,
          `  return known === 0 || (known === undefined && !(last?.localName === "script" && last.getAttribute("type") === "application/earkeep+json"));`,
          `};`,
          // An element is loaded when none of the page is there (the app appends it) or any one of them was not drawn by the server.
          `const wakeRoot = (tag) => {`,
          `  const all = [...document.querySelectorAll(tag)];`,
          `  if (!all.length || all.some(undrawn)) load(tag);`,
          `};`,
          `${R}.forEach(wakeRoot);`,
        ]
      : []),
    // After resuming is configured: defining an element renders it, and a render before that would not adopt the server's drawing.
    ...(registry ? [`import(${JSON.stringify(registry)});`] : []),
    `export { wake };`,
  ].join("\n");
}
