/** The machine's shared browser (src/server/chrome.ts, bin/chrome_server.js). */
import { execSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chrome, ensureChrome } from "../../src/server/chrome.ts";

const dir = join(tmpdir(), "earkeep-chrome");
// Ports of their own, so the shared browser other runs use is never stopped here.
let next = 9400 + Math.floor(Math.random() * 400);
const fresh = () => next++;
const servers = (port: number) =>
  execSync("ps -axo command", { encoding: "utf8" })
    .split("\n")
    .filter((l) => l.includes(`chrome_server.js ${port} `)).length;
const stop = (port: number) => execSync(`pkill -f 'chrome_server.js ${port} ' || true`);

const started: number[] = [];
afterEach(() => {
  for (const port of started.splice(0)) stop(port);
  vi.useRealTimers();
});

describe("the shared browser", () => {
  it("is started once for callers that come at the same time, and reused after", async () => {
    const port = fresh();
    started.push(port);
    const [a, b] = await Promise.all([ensureChrome({ port, channel: null }), ensureChrome({ port, channel: null })]);
    expect(a).toBe(`ws://127.0.0.1:${port}/earkeep-chrome`);
    expect(b).toBe(a);
    expect(servers(port)).toBe(1);
    expect(await ensureChrome({ port, channel: null })).toBe(a);
    expect(servers(port)).toBe(1);
  }, 60_000);

  it("hands out connections that keep it alive and leave it up when closed", async () => {
    const port = fresh();
    started.push(port);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const browser = await chrome({ port, channel: null });
    const page = await browser.newPage();
    await page.setContent("<p>shared</p>");
    expect(await page.textContent("p")).toBe("shared");
    utimesSync(join(dir, `${port}.alive`), new Date(0), new Date(0));
    vi.advanceTimersByTime(30_000);
    expect(Date.now() - (await import("node:fs")).statSync(join(dir, `${port}.alive`)).mtimeMs).toBeLessThan(10_000);
    await browser.close();
    expect(servers(port)).toBe(1);
  }, 60_000);

  it("takes over a start whose starter died, and one whose mark is already gone", async () => {
    mkdirSync(dir, { recursive: true });
    const stale = fresh();
    started.push(stale);
    writeFileSync(join(dir, `${stale}.starting`), "");
    utimesSync(join(dir, `${stale}.starting`), new Date(0), new Date(0));
    await ensureChrome({ port: stale, channel: null });
    expect(servers(stale)).toBe(1);

    const gone = fresh();
    started.push(gone);
    rmSync(join(dir, `${gone}.starting`), { force: true });
    // A mark that cannot be read: an exclusive create fails, and there is nothing to stat.
    symlinkSync(join(dir, "nowhere"), join(dir, `${gone}.starting`));
    await ensureChrome({ port: gone, channel: null });
    expect(servers(gone)).toBe(1);
  }, 60_000);

  it("starts the installed Chrome by default, and Playwright's Chromium on a port of its own", async () => {
    const port = fresh();
    started.push(port);
    await ensureChrome({ port });
    expect(execSync("ps -axo command", { encoding: "utf8" })).toContain(`chrome_server.js ${port} ${join(dir, `${port}.alive`)} chrome`);
    // The machine's shared Chromium, which the repository's browser projects use: left up for them.
    expect(await ensureChrome({ channel: null })).toBe("ws://127.0.0.1:9340/earkeep-chrome");
  }, 60_000);

  it("gives up when another caller's start never comes up", async () => {
    mkdirSync(dir, { recursive: true });
    const port = fresh();
    writeFileSync(join(dir, `${port}.starting`), "");
    await expect(ensureChrome({ port, timeout: 300 })).rejects.toThrow(`The shared browser did not start on port ${port}`);
    rmSync(join(dir, `${port}.starting`));
  });
});
