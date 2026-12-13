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
