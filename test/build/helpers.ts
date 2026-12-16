import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync, readFileSync } from "node:fs";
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

/** Replace a file's text in one step: the text goes to a temporary file (on the same filesystem) that is renamed over the file, so a reader
 * (the dev server's transform, say) never sees it truncated or half written, as it can with writeFileSync. */
export function replaceFile(root: string, path: string, content: string) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  // Beside the project folder, not in it: the dev server's watcher must see the rename onto the file and no other file.
  const temporary = `${root}.${process.pid}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, file);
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

/** Wait for a condition itself, polling it; the ceiling is only there so a broken run ends, a busy machine only takes longer.
 * A condition that throws is not met yet (it may have read something mid-change), but an error that lasts `patience`
 * without one clean answer is real and is rethrown; the last error is also what a timeout reports. */
export async function waitUntil(done: () => boolean | Promise<boolean>, what: string, ceiling = 100_000, patience = 20_000) {
  const until = Date.now() + ceiling;
  let failure: unknown;
  let failingSince = 0;
  const holds = async () => {
    try {
      const met = await done();
      failure = undefined;
      return met;
    } catch (error) {
      if (failure === undefined) failingSince = Date.now();
      failure = error ?? new Error("a condition threw nothing");
      if (Date.now() - failingSince > patience) throw error;
      return false;
    }
  };
  while (!(await holds())) {
    if (Date.now() > until) {
      throw new Error(
        `gave up waiting for ${what}${failure === undefined ? "" : `; the last error: ${failure instanceof Error ? failure.message : String(failure)}`}`,
      );
    }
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
 * carries a new trailing comment (so the text and its modified time differ) and the attempts are 500 ms apart at first, then further apart (doubling up to 8 s): on a busy machine the
 * watcher's report of a write can take longer than the gap, and a file rewritten faster than that is never read in step with what the
 * project last heard of it (a transform of it fails against the older text), where a pause lets the two meet. */
export async function writeUntil(root: string, path: string, code: string, done: () => boolean | Promise<boolean>, what: string) {
  let attempt = 0;
  let last = 0;
  let gap = 500;
  const write = () => {
    replaceFile(root, path, `${code}\n// write ${attempt++}\n`);
    last = Date.now();
  };
  write(); // first, so a condition that reads the file never meets it missing
  await waitUntil(async () => {
    if (await done()) return true;
    if (Date.now() - last >= gap) {
      write();
      gap = Math.min(gap * 2, 8_000);
    }
    return false;
  }, what);
}
