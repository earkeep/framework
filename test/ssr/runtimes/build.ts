/** Build the test app for the browser and for the server, once per test run. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import earkeep from "@earkeep/framework/vite";

const root = fileURLToPath(new URL("../app/", import.meta.url));

export interface Built {
  /** The client's files, index.html among them. */
  client: string;
  /** The server module, one file. */
  server: string;
}

export async function buildApp(): Promise<Built> {
  const out = mkdtempSync(join(tmpdir(), "earkeep-ssr-runtimes-"));
  const client = join(out, "client");
  const serverDir = join(out, "server");
  const common = {
    root,
    configFile: false as const,
    logLevel: "silent" as const,
    plugins: [earkeep({ gallery: false, external: ["AsyncLateViewModel", "BoundFormViewModel"] })],
  };
  await build({ ...common, build: { outDir: client, emptyOutDir: true } });
  await build({
    ...common,
    ssr: { target: "webworker", noExternal: true },
    build: {
      outDir: serverDir,
      emptyOutDir: true,
      ssr: "src/server.ts",
      rollupOptions: { external: [/^node:/], output: { entryFileNames: "server.js" } },
    },
  });
  return { client, server: join(serverDir, "server.js") };
}
