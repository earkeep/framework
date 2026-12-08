/**
 * One headless browser for the whole machine. Every test run, Vitest browser project and screenshot connects to
 * it instead of launching its own, so parallel runs open tabs in one process instead of starting a Chrome each.
 *
 * The browser is a Playwright browser server on a fixed local port (bin/chrome_server.js), started by the first
 * caller that finds the port closed. It stays up while callers touch its heartbeat file and exits after
 * fifteen minutes without one.
 */
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, rmSync, statSync, utimesSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright-core";

export interface ChromeOptions {
  /** "chrome" for the installed Google Chrome (the default); null for Playwright's own Chromium. */
  channel?: "chrome" | null;
  /** Default 9339 for Chrome, 9340 for Chromium. */
  port?: number;
  /** How long to wait for the browser to come up, default 30 s. */
  timeout?: number;
}

const dir = join(tmpdir(), "earkeep-chrome");
const serverScript = fileURLToPath(new URL("../../bin/chrome_server.js", import.meta.url));
/** A start older than this was a starter that died: the next caller starts it again. */
const STALE_START_MS = 60_000;

const portOf = (o: ChromeOptions) => o.port ?? (o.channel === null ? 9340 : 9339);
const heartbeatOf = (port: number) => join(dir, `${port}.alive`);

/** Keeps the server from exiting as idle. */
function touch(port: number) {
  mkdirSync(dir, { recursive: true });
  closeSync(openSync(heartbeatOf(port), "a"));
  const now = new Date();
  utimesSync(heartbeatOf(port), now, now);
}

function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });
}

/** Claims the start of the server, so two callers at once start one browser. False when another caller holds it. */
function claimStart(lock: string): boolean {
  try {
    closeSync(openSync(lock, "wx"));
    return true;
  } catch {
    const started = statSync(lock, { throwIfNoEntry: false });
    // Gone since: the start it marked is over, so try again.
    if (started && Date.now() - started.mtimeMs < STALE_START_MS) return false;
    rmSync(lock, { force: true });
    return claimStart(lock);
  }
}

/** The endpoint of the machine's browser server, starting it when it is not up. */
export async function ensureChrome(options: ChromeOptions = {}): Promise<string> {
  const port = portOf(options);
  const endpoint = `ws://127.0.0.1:${port}/earkeep-chrome`;
  touch(port);
  if (await listening(port)) return endpoint;
  const lock = join(dir, `${port}.starting`);
  const starting = claimStart(lock);
  if (starting) {
    const args = [serverScript, String(port), heartbeatOf(port), options.channel === null ? "" : "chrome"];
    spawn(process.execPath, args, { detached: true, stdio: "ignore" }).unref();
  }
  try {
    for (const deadline = Date.now() + (options.timeout ?? 30_000); Date.now() < deadline; await new Promise((r) => setTimeout(r, 100))) {
      if (await listening(port)) return endpoint;
    }
    throw new Error(`The shared browser did not start on port ${port} (bin/chrome_server.js).`);
  } finally {
    if (starting) rmSync(lock, { force: true });
  }
}

/** A connection to the machine's browser. close() disconnects; the browser stays up for the next caller. */
export async function chrome(options: ChromeOptions = {}): Promise<Browser> {
  const port = portOf(options);
  const browser = await chromium.connect(await ensureChrome(options));
  const beat = setInterval(() => touch(port), 30_000);
  beat.unref();
  browser.on("disconnected", () => clearInterval(beat));
  return browser;
}
