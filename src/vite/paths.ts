import { resolve, sep } from "node:path";

/** An absolute path with forward slashes, the form every file is known by in the plugin: TypeScript's file names
 * and Vite's ids have them on Windows too, where node:path's resolve() gives backslashes. */
export const filePath = (...parts: string[]) =>
  resolve(...parts)
    .split(sep)
    .join("/");
