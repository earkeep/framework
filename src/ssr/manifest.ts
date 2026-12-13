/** A Vite build manifest (`.vite/manifest.json`): each source module's chunk and the chunks it imports. */
export type ViteManifest = Record<string, { file: string; imports?: string[] }>;

/** For the renderer's `chunks` option: from a source module (as the manifest names it) to the URLs of its chunk and
 * every chunk that chunk imports, under `base`. A module the manifest does not know has none. */
export function chunksFrom(manifest: ViteManifest, base = "/"): (file: string) => string[] {
  return (file) => {
    const urls = new Set<string>();
    const walk = (key: string) => {
      const chunk = manifest[key];
      if (!chunk || urls.has(base + chunk.file)) return;
      urls.add(base + chunk.file);
      for (const next of chunk.imports ?? []) walk(next);
    };
    walk(file);
    return [...urls];
  };
}
