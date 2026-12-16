/** A build for renderers whose pages are not about resuming: no element of theirs is in the tables, so each host is drawn again by its browser. */
import type { ResumeBuild } from "../../src/ssr/render.ts";

export const build: ResumeBuild = { tables: { v: 1, tags: [] } };
