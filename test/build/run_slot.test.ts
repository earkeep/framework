/** The machine's one-run-at-a-time slot (test/run_slot.ts). */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import setup, { acquire, defaults, takeOver, type SlotOptions } from "../run_slot.ts";

const dirs: string[] = [];
const releases: (() => void)[] = [];
const options = (extra: Partial<SlotOptions> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "earkeep-slot-test-"));
  dirs.push(dir);
  const log: string[] = [];
  return { dir, log, o: { ...defaults(), dir, slots: 1, pollMs: 20, log: (m: string) => log.push(m), ...extra } satisfies SlotOptions };
};
afterEach(() => {
  for (const r of releases.splice(0)) r();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const take = async (o: SlotOptions) => {
  const release = await acquire(o);
  releases.push(release);
  return release;
};
const holder = (pid: number, since = Date.now()) => JSON.stringify({ pid, cwd: "/work/tree", command: "vitest --coverage", since });
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid!;

describe("the test slot", () => {
  it("is held by one run at a time, and handed on at release", async () => {
    const { o } = options();
    const release = await take(o);
    const slot = join(o.dir, "slot-0");
    expect(JSON.parse(readFileSync(slot, "utf8"))).toMatchObject({ pid: process.pid, cwd: process.cwd() });
    let second = false;
    const waiting = take(o).then(() => (second = true));
    await new Promise((r) => setTimeout(r, 150));
    expect(second).toBe(false);
    release();
    await waiting;
    expect(second).toBe(true);
  });

  it("allows as many runs at once as there are slots", async () => {
    const { o } = options({ slots: 2 });
    await take(o);
    await take(o);
    expect(readdirSync(o.dir).sort()).toEqual(["slot-0", "slot-1"]);
  });

  it("takes over a slot whose run is gone, and several waiters at once end with one holder", async () => {
    const { o } = options();
    writeFileSync(join(o.dir, "slot-0"), holder(deadPid()));
    let won = 0;
    const racers = Array.from({ length: 5 }, () => take({ ...o, capMs: 400 }).then(() => won++));
    await Promise.race(racers);
    await new Promise((r) => setTimeout(r, 100));
    expect(won).toBe(1);
    expect(JSON.parse(readFileSync(join(o.dir, "slot-0"), "utf8")).pid).toBe(process.pid);
    await Promise.all(racers); // The rest go ahead at the cap.
  });

  it("treats a slot not touched for a while as stale even when its pid is alive (a reused pid)", async () => {
    const { o } = options({ staleMs: 200 });
    const slot = join(o.dir, "slot-0");
    writeFileSync(slot, holder(process.pid));
    utimesSync(slot, new Date(Date.now() - 1000), new Date(Date.now() - 1000));
    await take(o);
    expect(JSON.parse(readFileSync(slot, "utf8")).since).toBeGreaterThan(Date.now() - 5000);
  });

  it("touches its slot while held, so it is never stale while its run lives", async () => {
    const { o } = options({ beatMs: 50 });
    await take(o);
    const slot = join(o.dir, "slot-0");
    utimesSync(slot, new Date(0), new Date(0));
    await new Promise((r) => setTimeout(r, 200));
    expect(Date.now() - statSync(slot).mtimeMs).toBeLessThan(5000);
  });

  it("waits for a slot that is half written, which is a claim in progress", async () => {
    const { o } = options({ capMs: 150 });
    writeFileSync(join(o.dir, "slot-0"), "");
    await take(o);
    expect(readFileSync(join(o.dir, "slot-0"), "utf8")).toBe("");
  });

  it("says who holds the slot and for how long, again every so often", async () => {
    const { o, log } = options({ tellMs: 100, capMs: 450 });
    writeFileSync(join(o.dir, "slot-0"), holder(process.pid, Date.now() - 12 * 60_000));
    await take(o);
    const told = log.filter((m) => m.startsWith("Waiting for another test run"));
    expect(told.length).toBeGreaterThanOrEqual(3);
    expect(told[0]).toContain(`pid ${process.pid} in /work/tree (vitest --coverage)`);
    expect(told[0]).toMatch(/12 min ago/);
  });

  it("goes ahead with a warning after waiting too long, and claims nothing", async () => {
    const { o, log } = options({ capMs: 150 });
    const slot = join(o.dir, "slot-0");
    writeFileSync(slot, holder(process.pid));
    const release = await take(o);
    expect(log.at(-1)).toMatch(/going ahead without a slot[\s\S]*pid \d+/);
    release();
    // The slot is still its holder's.
    expect(JSON.parse(readFileSync(slot, "utf8")).pid).toBe(process.pid);
  });

  it("does not release a slot that is no longer its own", async () => {
    const { o } = options();
    const release = await take(o);
    writeFileSync(join(o.dir, "slot-0"), holder(deadPid()));
    release();
    expect(existsSync(join(o.dir, "slot-0"))).toBe(true);
    release(); // Releasing twice is harmless.
  });

  it("raises what it cannot handle (a folder it cannot make)", async () => {
    const { o } = options();
    writeFileSync(join(o.dir, "file"), "");
    await expect(acquire({ ...o, dir: join(o.dir, "file", "inside") })).rejects.toThrow();
  });

  it("removes a stale slot only while it is still the file that was seen", () => {
    const { o } = options();
    const slot = join(o.dir, "slot-0");
    writeFileSync(slot, "fresh claim");
    takeOver(slot, "the stale one");
    expect(readFileSync(slot, "utf8")).toBe("fresh claim");
    takeOver(slot, "fresh claim");
    expect(existsSync(slot)).toBe(false);
    expect(existsSync(`${slot}.takeover`)).toBe(false);
  });

  it("leaves a slot to the waiter that is taking it over, and clears a takeover that died", () => {
    const { o } = options();
    const slot = join(o.dir, "slot-0");
    writeFileSync(slot, "stale");
    mkdirSync(`${slot}.takeover`);
    takeOver(slot, "stale");
    expect(existsSync(slot)).toBe(true);
    utimesSync(`${slot}.takeover`, new Date(0), new Date(0));
    takeOver(slot, "stale");
    expect(existsSync(`${slot}.takeover`)).toBe(false);
    takeOver(slot, "stale");
    expect(existsSync(slot)).toBe(false);
    takeOver(slot, "stale"); // Nothing there: nothing to do.
  });

  it("claims nothing in watch mode, and a slot otherwise", async () => {
    const { dir } = options();
    process.env.EARKEEP_TEST_SLOT_DIR = dir;
    try {
      (await setup({ vitest: { config: { watch: true } } }))();
      expect(existsSync(join(dir, "slot-0"))).toBe(false);
      const release = await setup({ vitest: { config: { watch: false } } });
      expect(JSON.parse(readFileSync(join(dir, "slot-0"), "utf8")).pid).toBe(process.pid);
      release();
      expect(existsSync(join(dir, "slot-0"))).toBe(false);
      (await setup())();
    } finally {
      delete process.env.EARKEEP_TEST_SLOT_DIR;
    }
  });
});
