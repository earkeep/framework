/**
 * One headless browser for the whole machine. Every test run, Vitest browser project and screenshot connects to
 * it instead of launching its own, so parallel runs open tabs in one process instead of starting a Chrome each.
 *
 * The browser is a Playwright browser server on a fixed local port (bin/chrome_server.js), started by the first
 * caller that finds the port closed. It stays up while some process that asked for it touches its heartbeat file
 * (every caller keeps beating for as long as it lives, whether it connected or not) and exits after fifteen
 * minutes without one, or as soon as the browser itself goes away.
 *
 * Its websocket path holds a random token, written with the server's pid and playwright-core version to an info
 * file in a per-user folder only that user can read, so other local users cannot drive the browser. The server's
 * output goes to a log file beside it, whose tail is in the error when a start fails.
 */
import { spawn } from "node:child_process";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, statSync, utimesSync, writeSync } from "node:fs";
import { createConnection } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright-core";

export interface ChromeOptions {
  /** "chrome" for the installed Google Chrome (the default); null for Playwright's own Chromium. */
  channel?: "chrome" | null;
  /** Default 9341 for Chrome, 9342 for Chromium. */
  port?: number;
  /** How long to wait for the browser to come up, default 30 s. */
  timeout?: number;
}

/** What the server writes about itself once it listens (bin/chrome_server.js). */
export interface ChromeInfo {
  pid: number;
  version: string;
  channel: string;
  wsPath: string;
  browserPid: number;
}

/** Per user (the uid), and readable by that user only. Not under the environment's TMPDIR or HOME, which differ
 * between a shell, an ssh session, cron, a git hook and an agent's sandbox: callers must meet in one place, so
 * /tmp where there are uids; on Windows the temp folder is the user's own already. */
export const CHROME_DIR = join(["/tmp", tmpdir()][Number(process.platform === "win32")], `earkeep-chrome-${[process.getuid?.()].join("")}`);
const serverScript = fileURLToPath(new URL("../../bin/chrome_server.js", import.meta.url));
const version: string = createRequire(import.meta.url)("playwright-core/package.json").version;
/** A start older than this was a starter that hung: the next caller starts it again. A dead starter is seen at once. */
const STALE_START_MS = 60_000;
/** A server just started listens a moment before its info file is there; past this, whatever listens is not ours. */
const FOREIGN_GRACE_MS = 2_000;
const LOG_TAIL = 2_000;

const portOf = (o: ChromeOptions) => o.port ?? (o.channel === null ? 9342 : 9341);
export const heartbeatOf = (port: number) => join(CHROME_DIR, `${port}.alive`);
export const infoOf = (port: number) => join(CHROME_DIR, `${port}.json`);
const logOf = (port: number) => join(CHROME_DIR, `${port}.log`);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

const readText = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

/** The server's own record of itself, or nothing when it is not (yet) there. */
export function readInfo(port: number): ChromeInfo | undefined {
  try {
    return JSON.parse(readText(infoOf(port)));
  } catch {
    return undefined;
  }
}

/** Throws unless the folder is the user's own and closed to everyone else: in a shared temp folder (Linux's /tmp)
 * another user could have made it first, read the token, or planted an info file pointing at their own listener.
 * `uid` is undefined where there are no uids (Windows). */
export function checkPrivate(dir: string, stat: { uid: number; mode: number }, uid: number | undefined) {
  if (uid === undefined) return;
  if (stat.uid !== uid || stat.mode & 0o077) {
    throw new Error(
      `${dir} is not private to this user (owner ${stat.uid}, mode ${(stat.mode & 0o777).toString(8)}); remove it and try again.`,
    );
  }
}

/** Keeps the server from exiting as idle. */
function touch(port: number) {
  mkdirSync(CHROME_DIR, { recursive: true, mode: 0o700 });
  checkPrivate(CHROME_DIR, lstatSync(CHROME_DIR), process.getuid?.());
  closeSync(openSync(heartbeatOf(port), "a"));
  const now = new Date();
  utimesSync(heartbeatOf(port), now, now);
}

/** Every process that asked for the browser keeps its heartbeat going for as long as it lives, connected or not:
 * Vitest's browser provider connects on its own and never beats. */
const beating = new Set<number>();
function beat(port: number) {
  if (beating.has(port)) return;
  beating.add(port);
  setInterval(() => {
    try {
      touch(port);
    } catch {
      // A beat that fails (a full disk) must not take the host process down; the next one tries again.
    }
  }, 30_000).unref();
}

function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });
}

/** Claims the start of the server, so two callers at once start one browser (a second server would only fail to
 * take the port). The mark holds the starter's pid, so a starter that died is replaced at once. False when
 * another live caller holds it. */
function claimStart(lock: string): boolean {
  try {
    const fd = openSync(lock, "wx");
    writeSync(fd, String(process.pid));
    closeSync(fd);
    return true;
  } catch {
    const marked = statSync(lock, { throwIfNoEntry: false });
    if (marked && Date.now() - marked.mtimeMs < STALE_START_MS) {
      const pid = Number(readText(lock)); // Gone since: empty, and the start it marked is over.
      // Not written yet counts as held: the starter is between creating the mark and writing its pid.
      if (pid ? alive(pid) : marked.size === 0) return false;
    }
    rmSync(lock, { force: true });
    return claimStart(lock);
  }
}

/** The endpoint when the machine's server is up, nothing while it is not (or only just starting). Throws when
 * the port is held by something else, or by a server of another playwright-core version. */
async function running(port: number, seen: { since?: number }): Promise<string | undefined> {
  if (!(await listening(port))) {
    seen.since = undefined;
    return undefined;
  }
  const info = readInfo(port);
  if (info && alive(info.pid)) {
    if (info.version !== version) {
      throw new Error(
        `The shared browser on port ${port} (pid ${info.pid}) runs playwright-core ${info.version}, this is ${version}. ` +
          `Stop it (kill ${info.pid}) and try again; it stays up while any run of that checkout lives.`,
      );
    }
    return `ws://127.0.0.1:${port}/${info.wsPath}`;
  }
  seen.since ??= Date.now();
  if (Date.now() - seen.since > FOREIGN_GRACE_MS) {
    throw new Error(
      `Port ${port} is held by something that is not the shared browser (no live server recorded in ${infoOf(port)}). ` +
        `Free the port (lsof -nP -iTCP:${port} -sTCP:LISTEN shows what holds it) or pass another one.`,
    );
  }
  return undefined;
}

/** The end of what the server printed, for the error of a start that failed. */
function logTail(port: number): string {
  const tail = readText(logOf(port)).slice(-LOG_TAIL).trim();
  return tail ? `\nIts output (${logOf(port)}):\n${tail}` : "";
}

/** The endpoint of the machine's browser server, starting it when it is not up. */
export async function ensureChrome(options: ChromeOptions = {}): Promise<string> {
  const port = portOf(options);
  touch(port);
  beat(port);
  const lock = join(CHROME_DIR, `${port}.starting`);
  const seen: { since?: number } = {};
  const deadline = Date.now() + (options.timeout ?? 30_000);
  let exited = false;
  let child = false;
  try {
    for (;;) {
      const endpoint = await running(port, seen);
      if (endpoint) return endpoint;
      // A server that lost the race for the port exits too, but then the port is listening: that is not a failure.
      if (exited && seen.since === undefined) {
        throw new Error(`The shared browser exited before it came up on port ${port} (bin/chrome_server.js).${logTail(port)}`);
      }
      if (Date.now() >= deadline) {
        throw new Error(`The shared browser did not start on port ${port} (bin/chrome_server.js).${child ? logTail(port) : ""}`);
      }
      // Never while something listens: a server started then only fails on the taken port.
      if (!child && seen.since === undefined && claimStart(lock)) {
        child = true;
        const out = openSync(logOf(port), "w");
        const args = [serverScript, String(port), heartbeatOf(port), options.channel === null ? "" : "chrome", infoOf(port)];
        const started = spawn(process.execPath, args, { detached: true, stdio: ["ignore", out, out], windowsHide: true });
        closeSync(out);
        const gone = () => (exited = true);
        started.once("exit", gone);
        started.once("error", gone);
        started.unref();
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  } finally {
    if (child) rmSync(lock, { force: true });
  }
}

/** A connection to the machine's browser. close() disconnects; the browser stays up for the next caller. */
export async function chrome(options: ChromeOptions = {}): Promise<Browser> {
  const endpoint = await ensureChrome(options);
  try {
    return await chromium.connect(endpoint, { timeout: 15_000 });
  } catch {
    // The server idled out or crashed between finding it and connecting: find or start it again, once.
    return await chromium.connect(await ensureChrome(options), { timeout: 15_000 });
  }
}
