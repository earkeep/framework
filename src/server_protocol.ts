/**
 * What the client half of the framework and the server renderer (src/ssr) agree on, in one place and with no imports
 * of its own, so both sides read it without reading each other.
 *
 * The keys are `Symbol.for`, not module-local symbols, on purpose: the renderer and the app's modules do not always
 * share one copy of this file. The Vite dev server loads the app through Vite's module runner while the renderer runs
 * as plain Node modules, so each side holds its own instance, and only a registry symbol makes them meet.
 */

/** How a document runs code in the request it belongs to. The server DOM's `Document` has it, and the framework's
 * scheduler runs a document's renders through it (queue.ts). */
export const RUN = Symbol.for("earkeep.run");

/** The pages' lists of the source modules of the overlays they drew, kept on the global object (see above). */
const OVERLAY_FILES = Symbol.for("earkeep.overlayFiles");

type FilesByPage = WeakMap<object, Set<string>>;

/** The source modules of the overlays `doc` drew so far, when any was recorded: the renderer turns them into preloads. */
export function overlayFilesOf(doc: object): Set<string> | undefined {
  return (globalThis as Record<symbol, FilesByPage | undefined>)[OVERLAY_FILES]?.get(doc);
}

/** The list of `doc`, made on first use: an overlay records the module it loaded as it draws. */
export function recordOverlayFile(doc: object, file: string) {
  const global = globalThis as Record<symbol, FilesByPage | undefined>;
  const byPage = (global[OVERLAY_FILES] ??= new WeakMap());
  let files = byPage.get(doc);
  if (!files) byPage.set(doc, (files = new Set()));
  files.add(file);
}

/** What each container rendered into holds: its root part. Kept on the global object (see above), so the resume writer
 * of the renderer finds the parts of the app's templates whichever copy of the template module drew them. */
const PART_ROOTS = Symbol.for("earkeep.partRoots");

/** The map of containers to the root parts rendered into them, made on first use. */
export function partRoots<T extends object>(): WeakMap<object, T> {
  const global = globalThis as Record<symbol, WeakMap<object, T> | undefined>;
  return (global[PART_ROOTS] ??= new WeakMap());
}

const OVERLAY_PATHS = Symbol.for("earkeep.overlayPaths");

/** Note the path of the overlay a view made while rendering on the server: the resume writer lists a host's overlays. */
export function recordOverlayPath(host: object, path: string) {
  const global = globalThis as Record<symbol, WeakMap<object, string> | undefined>;
  (global[OVERLAY_PATHS] ??= new WeakMap()).set(host, path);
}

/** The path of the overlay `host` made on the server, if it made one. */
export function overlayPathOf(host: object): string | undefined {
  return (globalThis as Record<symbol, WeakMap<object, string> | undefined>)[OVERLAY_PATHS]?.get(host);
}

const GIVEN = Symbol.for("earkeep.given");

/** Note how to read what a light-DOM element was given before it first rendered, as the server draws it: the resume writer
 * puts a host it cannot describe back to that (SSR-26). */
export function recordGiven(host: object, nodes: () => unknown[]) {
  const global = globalThis as Record<symbol, WeakMap<object, () => unknown[]> | undefined>;
  (global[GIVEN] ??= new WeakMap()).set(host, nodes);
}

/** The nodes `host` was given, when it drew them on the server (a slot passed on is its markers and what is between them). */
export function givenOf(host: object): unknown[] | undefined {
  return (globalThis as Record<symbol, WeakMap<object, () => unknown[]> | undefined>)[GIVEN]?.get(host)?.();
}

// What the renderer's resume writer shares with the client half, reached through this file (SSR-21).
export { EVENTS, KIND, RESUME_DEV_URL, RESUME_FILE, RESUME_TABLES_ID, defineTables, fnv1a, wireProblem } from "./resume/wire.ts";
export { bootstrap } from "./resume/bootstrap.ts";
export type { BuildTables, GlobalScript, HostScript, ItemScript, PartScript, ResumeTables } from "./resume/wire.ts";
export { END, START, listenerOf } from "./scan.ts";
export { DEV } from "./flags.ts";
