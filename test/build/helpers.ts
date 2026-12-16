import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type InlineConfig, type ViteDevServer } from "vite";
import type { Browser } from "playwright-core";
import { chrome as sharedChrome } from "../../src/server/chrome.ts";
import earkeep, { type EarkeepOptions } from "../../src/vite/index.ts";

export const framework = fileURLToPath(new URL("../../src/", import.meta.url));

/** The node_modules that holds vite: the package's own when it is developed
 * on its own, the workspace root's when a monorepo holds it (npm hoists). */
export const nodeModules = (() => {
  const vite = fileURLToPath(import.meta.resolve("vite"));
  return vite.slice(0, vite.lastIndexOf("/node_modules/") + "/node_modules".length);
})();

export type Files = Record<string, string>;

const dirs: string[] = [];
export function cleanup() {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** Write files into a fresh temporary folder. */
export function writeProject(files: Files): string {
  const root = mkdtempSync(join(tmpdir(), "earkeep-e2e-"));
  dirs.push(root);
  for (const [path, content] of Object.entries(files)) writeFile(root, path, content);
  return root;
}

export function writeFile(root: string, path: string, content: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

export function editFile(root: string, path: string, edit: (code: string) => string) {
  const before = readFileSync(join(root, path), "utf8");
  const after = edit(before);
  if (after === before) throw new Error(`editing ${path} changed nothing`);
  writeFileSync(join(root, path), after);
}

export function viteConfig(root: string, options: EarkeepOptions = {}, extra: InlineConfig = {}): InlineConfig {
  return {
    root,
    configFile: false,
    logLevel: "silent",
    resolve: {
      alias: [
        { find: /^@earkeep\/framework$/, replacement: `${framework}index.ts` },
        { find: /^@earkeep\/framework\/resume$/, replacement: `${framework}resume/runtime.ts` },
        { find: /^@earkeep\/framework\/(.*)$/, replacement: `${framework}$1.ts` },
      ],
    },
    plugins: [earkeep(options)],
    ...extra,
  };
}

export async function startDev(
  root: string,
  options: EarkeepOptions = {},
  extra: InlineConfig = {},
): Promise<ViteDevServer & { url: string }> {
  const server = await createServer(viteConfig(root, options, { server: { port: 0, host: "127.0.0.1" }, ...extra }));
  await server.listen();
  const address = server.httpServer!.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return Object.assign(server, { url: `http://127.0.0.1:${port}` });
}

let browser: Promise<Browser> | null = null;
export function chrome(): Promise<Browser> {
  // The machine's one Chrome (src/server/chrome.ts): closing disconnects, the browser stays for the next run.
  return (browser ??= sharedChrome());
}
export async function closeChrome() {
  if (browser) await (await browser).close();
  browser = null;
}

/** Wait for a condition itself, polling it; the ceiling is only there so a broken run ends, a busy machine only takes longer. */
export async function waitUntil(done: () => boolean | Promise<boolean>, what: string, ceiling = 100_000) {
  const until = Date.now() + ceiling;
  while (!(await done())) {
    if (Date.now() > until) throw new Error(`gave up waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** The messages the dev server sends its pages, recorded as they go (what a test waits on instead of guessing a delay). */
export function recordMessages(server: ViteDevServer) {
  const sent: { type: string; event?: string }[] = [];
  const send = server.ws.send.bind(server.ws);
  server.ws.send = ((payload: { type: string; event?: string }) => {
    sent.push(payload);
    return send(payload as never);
  }) as typeof server.ws.send;
  return {
    sent,
    count: (type: string, event?: string) => sent.filter((m) => m.type === type && (event === undefined || m.event === event)).length,
  };
}

/** Write a source file and keep writing it until `done` holds. The file watcher (chokidar) drops a second change of a
 * path that comes within 50 ms of the first, so one write can go unreported however the test waits; each attempt
 * carries a new trailing comment (so the text and its modified time differ) and the attempts are 500 ms apart. */
export async function writeUntil(root: string, path: string, code: string, done: () => boolean | Promise<boolean>, what: string) {
  let attempt = 0;
  let last = 0;
  await waitUntil(async () => {
    if (await done()) return true;
    if (attempt === 0 || Date.now() - last >= 500) {
      writeFile(root, path, `${code}\n// write ${attempt++}\n`);
      last = Date.now();
    }
    return false;
  }, what);
}
