/** The machine's shared browser (src/server/chrome.ts, bin/chrome_server.js). */
import { execSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHROME_DIR as dir, checkPrivate, chrome, ensureChrome, heartbeatOf, infoOf, readInfo } from "../../src/server/chrome.ts";

// Ports of their own (9500-9599), so the shared browser other runs use is never stopped here.
let next = 9500 + Math.floor(Math.random() * 50);
const used: number[] = [];
const fresh = () => (used.push(next), next++);
const posix = process.platform !== "win32";
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** How many servers run for a port (ps, so only where there is one). */
const servers = (port: number) =>
  execSync("ps -axo command", { encoding: "utf8" })
    .split("\n")
    .filter((l) => l.includes(`chrome_server.js ${port} `)).length;
const until = async (what: string, done: () => boolean, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (done()) return;
  throw new Error(`Timed out waiting for ${what}`);
};

const started: number[] = [];
const holders: Server[] = [];
afterEach(() => {
  for (const port of started.splice(0)) {
    const pid = readInfo(port)?.pid;
    if (pid && alive(pid)) process.kill(pid, "SIGTERM");
  }
  for (const port of used.splice(0)) {
    // What the tests leave in the real folder.
    for (const ext of ["alive", "log", "json", "starting"]) rmSync(join(dir, `${port}.${ext}`), { recursive: true, force: true });
  }
  for (const holder of holders.splice(0)) holder.close();
  delete process.env.EARKEEP_CHROME_IDLE_MS;
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const hold = (port: number) => new Promise<void>((resolve) => holders.push(createServer().listen(port, "127.0.0.1", resolve)));

describe("the shared browser", () => {
  it("is started once for callers that come at the same time, and reused after", async () => {
    const port = fresh();
    started.push(port);
    const [a, b] = await Promise.all([ensureChrome({ port, channel: null }), ensureChrome({ port, channel: null })]);
    expect(a).toMatch(new RegExp(`^ws://127\\.0\\.0\\.1:${port}/earkeep-chrome-[\\d.]+-[0-9a-f]{32}$`));
    expect(b).toBe(a);
    if (posix) expect(servers(port)).toBe(1);
    expect(await ensureChrome({ port, channel: null })).toBe(a);
    if (posix) expect(servers(port)).toBe(1);
  }, 60_000);

  it("lives in a folder every caller finds, whatever its TMPDIR or HOME", () => {
    if (posix) expect(dir).toBe(`/tmp/earkeep-chrome-${process.getuid!()}`);
    expect(dir).toMatch(/earkeep-chrome-/);
  });

  it("keeps its endpoint to the user: the token is in a file only the user reads", async () => {
    const port = fresh();
    started.push(port);
    await ensureChrome({ port, channel: null });
    if (posix) {
      expect(statSync(infoOf(port)).mode & 0o077).toBe(0);
      expect(statSync(dir).mode & 0o077).toBe(0);
    }
    expect(readInfo(port)).toMatchObject({ channel: "", pid: expect.any(Number), browserPid: expect.any(Number) });
    expect(readInfo(fresh())).toBeUndefined();
  }, 60_000);

  it("hands out connections and leaves the browser up when they are closed", async () => {
    const port = fresh();
    started.push(port);
    const browser = await chrome({ port, channel: null });
    const page = await browser.newPage();
    await page.setContent("<p>shared</p>");
    expect(await page.textContent("p")).toBe("shared");
    await browser.close();
    expect(alive(readInfo(port)!.pid)).toBe(true);
  }, 60_000);

  it("keeps beating for as long as the process that asked lives, connected or not", async () => {
    const port = fresh();
    started.push(port);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await ensureChrome({ port, channel: null });
    utimesSync(heartbeatOf(port), new Date(0), new Date(0));
    vi.advanceTimersByTime(30_000);
    expect(Date.now() - statSync(heartbeatOf(port)).mtimeMs).toBeLessThan(10_000);
    // Asking again does not start a second beat.
    await ensureChrome({ port, channel: null });
    expect(vi.getTimerCount()).toBe(1);
    // A beat that cannot touch the file does not throw out of the timer.
    rmSync(heartbeatOf(port), { force: true });
    mkdirSync(heartbeatOf(port));
    expect(() => vi.advanceTimersByTime(30_000)).not.toThrow();
    rmSync(heartbeatOf(port), { recursive: true });
  }, 60_000);

  it("exits when nobody has asked for it for the idle time", async () => {
    const port = fresh();
    started.push(port);
    process.env.EARKEEP_CHROME_IDLE_MS = "1500";
    await ensureChrome({ port, channel: null });
    const { pid } = readInfo(port)!;
    utimesSync(heartbeatOf(port), new Date(0), new Date(0));
    await until("the idle server to exit", () => !alive(pid));
    expect(readInfo(port)).toBeUndefined();
  }, 60_000);

  it("exits when its browser crashes, and the next caller gets a fresh one", async () => {
    const port = fresh();
    started.push(port);
    await ensureChrome({ port, channel: null });
    const first = readInfo(port)!;
    process.kill(first.browserPid, "SIGKILL");
    await until("the server to exit with its browser", () => !alive(first.pid));
    await until("its info to go", () => readInfo(port) === undefined);
    await ensureChrome({ port, channel: null });
    const second = readInfo(port)!;
    expect(second.pid).not.toBe(first.pid);
    // The endpoint stays the same across a restart, so a session that kept it can reconnect.
    expect(second.wsPath).toBe(first.wsPath);
    if (posix) expect(servers(port)).toBe(1);
  }, 60_000);

  it("connects again once when the server went away just before the connect", async () => {
    const port = fresh();
    started.push(port);
    const connect = vi.spyOn(chromium, "connect");
    connect.mockRejectedValueOnce(new Error("closed under us"));
    const browser = await chrome({ port, channel: null });
    expect(connect).toHaveBeenCalledTimes(2);
    await browser.close();
  }, 60_000);

  it("takes over a start whose starter died, and one whose mark is already gone", async () => {
    mkdirSync(dir, { recursive: true });
    const stale = fresh();
    started.push(stale);
    writeFileSync(join(dir, `${stale}.starting`), String(process.pid));
    utimesSync(join(dir, `${stale}.starting`), new Date(0), new Date(0));
    await ensureChrome({ port: stale, channel: null });
    if (posix) expect(servers(stale)).toBe(1);

    const gone = fresh();
    started.push(gone);
    rmSync(join(dir, `${gone}.starting`), { force: true });
    // A mark that cannot be read: an exclusive create fails, and there is nothing to stat.
    if (posix) symlinkSync(join(dir, "nowhere"), join(dir, `${gone}.starting`));
    await ensureChrome({ port: gone, channel: null });
    if (posix) expect(servers(gone)).toBe(1);
  }, 60_000);

  it("does not wait out the mark of a starter that is no longer there", async () => {
    mkdirSync(dir, { recursive: true });
    const port = fresh();
    started.push(port);
    const dead = spawnSync(process.execPath, ["-e", ""]).pid!;
    writeFileSync(join(dir, `${port}.starting`), String(dead));
    const t = Date.now();
    await ensureChrome({ port, channel: null, timeout: 20_000 });
    expect(Date.now() - t).toBeLessThan(15_000);
  }, 60_000);

  it("starts the installed Chrome by default, and Playwright's Chromium on a port of its own", async () => {
    const port = fresh();
    started.push(port);
    await ensureChrome({ port });
    expect(readInfo(port)!.channel).toBe("chrome");
    // The machine's shared Chromium, which the repository's browser projects use: left up for them.
    expect(await ensureChrome({ channel: null })).toMatch(/^ws:\/\/127\.0\.0\.1:9342\/earkeep-chrome-/);
  }, 60_000);

  it("uses 9341 for Chrome and 9342 for Chromium when no port is given", async () => {
    expect(await ensureChrome()).toMatch(/^ws:\/\/127\.0\.0\.1:9341\/earkeep-chrome-/);
    expect(await ensureChrome({ channel: null })).toMatch(/^ws:\/\/127\.0\.0\.1:9342\//);
  }, 60_000);

  it("insists on a folder that is the user's own and closed to others", () => {
    expect(() => checkPrivate("/d", { uid: 5, mode: 0o40700 }, undefined)).not.toThrow();
    expect(() => checkPrivate("/d", { uid: 5, mode: 0o40700 }, 5)).not.toThrow();
    expect(() => checkPrivate("/d", { uid: 6, mode: 0o40700 }, 5)).toThrow(/not private to this user \(owner 6/);
    expect(() => checkPrivate("/d", { uid: 5, mode: 0o40777 }, 5)).toThrow(/mode 777/);
  });

  it("gives up when another caller's start never comes up", async () => {
    mkdirSync(dir, { recursive: true });
    const port = fresh();
    writeFileSync(join(dir, `${port}.starting`), "");
    await expect(ensureChrome({ port, timeout: 300 })).rejects.toThrow(`The shared browser did not start on port ${port}`);
    writeFileSync(join(dir, `${port}.starting`), String(process.pid));
    await expect(ensureChrome({ port, timeout: 300 })).rejects.toThrow(`The shared browser did not start on port ${port}`);
    rmSync(join(dir, `${port}.starting`));
  });

  it("fails at once with what the server printed when it exits before listening", async () => {
    const port = fresh();
    started.push(port);
    const t = Date.now();
    // No browser installed where the server looks: it dies on launch, saying why.
    process.env.PLAYWRIGHT_BROWSERS_PATH = mkdtempSync(join(tmpdir(), "earkeep-no-browsers-"));
    try {
      await expect(ensureChrome({ port, channel: null })).rejects.toThrow(
        new RegExp(`exited before it came up on port ${port}[\\s\\S]*Its output[\\s\\S]*xecutable`),
      );
    } finally {
      rmSync(process.env.PLAYWRIGHT_BROWSERS_PATH, { recursive: true, force: true });
      delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    }
    expect(Date.now() - t).toBeLessThan(15_000);
  }, 60_000);

  it("quotes no log when the server it started has not said anything yet", async () => {
    const port = fresh();
    started.push(port);
    const error = await ensureChrome({ port, channel: null, timeout: 150 }).catch((e: Error) => e);
    expect((error as Error).message).toMatch(new RegExp(`did not start on port ${port} \\(bin/chrome_server.js\\)\\.$`));
  }, 60_000);

  it("says which port is held when something else listens there", async () => {
    const port = fresh();
    await hold(port);
    await expect(ensureChrome({ port, channel: null })).rejects.toThrow(
      new RegExp(`Port ${port} is held by something that is not the shared browser[\\s\\S]*lsof`),
    );
  }, 60_000);

  it("refuses a server of another playwright-core version, naming it", async () => {
    mkdirSync(dir, { recursive: true });
    const port = fresh();
    await hold(port);
    writeFileSync(infoOf(port), JSON.stringify({ pid: process.pid, version: "0.0.1", channel: "", wsPath: "x", browserPid: 1 }));
    await expect(ensureChrome({ port, channel: null })).rejects.toThrow(/runs playwright-core 0\.0\.1, this is \d/);
    rmSync(infoOf(port));
  }, 60_000);
});
