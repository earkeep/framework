/** The machine's one-run-at-a-time slot (test/run_slot.ts). */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import setup, { acquire, defaults, live, startOf, takeOver, type SlotOptions } from "../run_slot.ts";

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
const holder = (pid: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ pid, start: startOf(pid), cwd: "/work/tree", command: "vitest --coverage", since: Date.now(), ...extra });
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid!;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the test slot", () => {
  it("lives in a folder every caller finds, whatever its TMPDIR or HOME", () => {
    delete process.env.EARKEEP_TEST_SLOT_DIR;
    if (process.platform !== "win32") expect(defaults().dir).toBe(`/tmp/earkeep-test-slots-${process.getuid!()}`);
  });

  it("is held by one run at a time, and handed on at release", async () => {
    const { o } = options();
    const release = await take(o);
    const slot = join(o.dir, "slot-0");
    expect(JSON.parse(readFileSync(slot, "utf8"))).toMatchObject({ pid: process.pid, cwd: process.cwd(), start: startOf(process.pid) });
    let second = false;
    const waiting = take(o).then(() => (second = true));
    await pause(150);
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

  it("hands the slot on in the order the runs came", async () => {
    const { o } = options();
    const release = await take(o);
    const order: number[] = [];
    const waiters = [1, 2, 3].map((n) => take(o).then((r) => (order.push(n), r())));
    // Each files its ticket in the order of this loop.
    await pause(100);
    release();
    await Promise.all(waiters);
    expect(order).toEqual([1, 2, 3]);
    expect(readdirSync(o.dir)).toEqual([]);
  });

  it("drops the ticket of a waiter that died, and moves on", async () => {
    const { o } = options();
    const release = await take(o);
    writeFileSync(join(o.dir, "ticket-000000000000001-0000000001-000000"), holder(deadPid()));
    let got = false;
    const waiting = take(o).then(() => (got = true));
    await pause(100);
    release();
    await waiting;
    expect(got).toBe(true);
  });

  it("takes over a slot whose run is gone, and several waiters at once never hold it together", async () => {
    const { o } = options();
    writeFileSync(join(o.dir, "slot-0"), holder(deadPid()));
    let holding = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        const release = await acquire(o);
        most = Math.max(most, ++holding);
        await pause(30);
        holding--;
        release();
      }),
    );
    expect(most).toBe(1);
  });

  it("takes over the slot of a pid that was reused by another process", async () => {
    const { o } = options();
    // Our own pid, alive, but not with the start time the slot recorded: a run that was killed, its pid reused.
    writeFileSync(join(o.dir, "slot-0"), holder(process.pid, { start: "Thu Jan  1 00:00:00 1970" }));
    await take(o);
    expect(JSON.parse(readFileSync(join(o.dir, "slot-0"), "utf8")).start).toBe(startOf(process.pid));
  });

  it("never takes the slot of a live run for its age (a laptop's sleep stops the holder's clock)", async () => {
    const { o } = options({ staleMs: 100 });
    const slot = join(o.dir, "slot-0");
    writeFileSync(slot, holder(process.pid));
    utimesSync(slot, new Date(0), new Date(0));
    let got = false;
    const waiting = take(o).then(() => (got = true));
    await pause(300);
    expect(got).toBe(false);
    rmSync(slot);
    await waiting;
  });

  it("waits for a slot file it cannot read (an older format, a bare pid) until it is old", async () => {
    // Old enough to count only after 1.5 s: a timer that fires late on a loaded machine must not outlast it.
    const { o } = options({ staleMs: 1500 });
    const slot = join(o.dir, "slot-0");
    writeFileSync(slot, String(process.pid));
    let got = false;
    const waiting = take(o).then(() => (got = true));
    await pause(100);
    expect(got).toBe(false);
    await waiting;
    expect(JSON.parse(readFileSync(slot, "utf8")).pid).toBe(process.pid);
  });

  it("knows a live process by its pid and its start time", () => {
    const me = { pid: process.pid, start: startOf(process.pid), cwd: "", command: "", since: Date.now() };
    expect(live(me)).toBe(true);
    expect(live({ ...me, start: undefined, since: Date.now() })).toBe(true);
    // No start time to tell a reused pid by: a run of six hours ago is taken to be over.
    expect(live({ ...me, start: undefined, since: Date.now() - 7 * 3_600_000 })).toBe(false);
    expect(live({ ...me, start: "long ago" })).toBe(false);
    expect(live({ ...me, pid: deadPid() })).toBe(false);
    expect(startOf(deadPid())).toBeUndefined();
  });

  it("says who holds the slot and for how long, again every so often", async () => {
    const { o, log } = options({ tellMs: 100 });
    const slot = join(o.dir, "slot-0");
    writeFileSync(slot, holder(process.pid, { since: Date.now() - 12 * 60_000 }));
    const waiting = take(o);
    await pause(450);
    rmSync(slot);
    await waiting;
    const told = log.filter((m) => m.startsWith("Waiting for another test run"));
    expect(told.length).toBeGreaterThanOrEqual(3);
    expect(told[0]).toContain(`pid ${process.pid} in /work/tree (vitest --coverage)`);
    expect(told[0]).toMatch(/12 min ago/);
  });

  it("warns louder after a long wait, names the process to stop, and still never goes ahead", async () => {
    const { o, log } = options({ tellMs: 50, warnMs: 100 });
    const slot = join(o.dir, "slot-0");
    writeFileSync(slot, holder(process.pid));
    let got = false;
    const waiting = take(o).then(() => (got = true));
    await pause(400);
    expect(got).toBe(false);
    expect(log.at(-1)).toMatch(
      new RegExp(`Still waiting for another test run after [\\s\\S]*kill -9 ${process.pid}[\\s\\S]*never goes ahead without a slot`),
    );
    rmSync(slot);
    await waiting;
  });

  it("names the files to remove when the holder cannot be read", async () => {
    const { o, log } = options({ tellMs: 50, warnMs: 100, staleMs: 10 * 60_000 });
    const slot = join(o.dir, "slot-0");
    writeFileSync(slot, "?");
    const waiting = take(o);
    await pause(300);
    rmSync(slot);
    await waiting;
    expect(log.at(-1)).toContain(`remove ${slot}`);
  });

  it("names the waiters queued before it, so a stuck head of the queue is seen", async () => {
    const { o, log } = options({ tellMs: 50 });
    // No slot is held; a live waiter sits at the head of the queue and does not poll (stopped).
    const head = join(o.dir, "ticket-000000000000001-0000000001-000000");
    writeFileSync(head, holder(process.pid, { command: "npm test (stopped)" }));
    const waiting = take(o);
    await pause(200);
    expect(log.at(-1)).toMatch(/Ahead: pid \d+ in \/work\/tree \(npm test \(stopped\)\).* \(queued before this run\)/);
    rmSync(head);
    await waiting;
  });

  it("reads a process's start time the same whatever the caller's locale and zone", () => {
    const before = startOf(process.pid);
    const kept = { TZ: process.env.TZ, LC_ALL: process.env.LC_ALL };
    process.env.TZ = "Pacific/Auckland";
    process.env.LC_ALL = "cs_CZ.UTF-8";
    try {
      expect(startOf(process.pid)).toBe(before);
    } finally {
      for (const [k, v] of Object.entries(kept)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("closes the folder to other users when it was left open", async () => {
    if (process.platform === "win32") return;
    const { o } = options();
    chmodSync(o.dir, 0o777);
    await take(o);
    expect(statSync(o.dir).mode & 0o077).toBe(0);
  });

  it("dates a hold from when the slot was taken, not from when the run began to wait", async () => {
    const { o } = options();
    const release = await take(o);
    const began = Date.now();
    const waiting = take(o);
    await pause(200);
    release();
    await waiting;
    expect(JSON.parse(readFileSync(join(o.dir, "slot-0"), "utf8")).since).toBeGreaterThanOrEqual(began + 150);
  });

  it("tells a hung holder from a stuck queue head in what it says to stop", async () => {
    const { o, log } = options({ tellMs: 50, warnMs: 0 });
    const head = join(o.dir, "ticket-000000000000001-0000000001-000000");
    writeFileSync(head, holder(process.pid, { command: "queued" }));
    const waiting = take(o);
    await pause(200);
    // No slot is held, so the first waiter is the one that is stuck.
    expect(log.at(-1)).toContain(`(kill -9 ${process.pid}); this run never goes ahead`);
    rmSync(head);
    await waiting;
  });

  it("does not tell to stop a holder that is gone: the stuck head of the queue is the blocker", async () => {
    const { o, log } = options({ tellMs: 50, warnMs: 0 });
    const gone = deadPid();
    writeFileSync(join(o.dir, "slot-0"), holder(gone));
    // The waiter at the head is alive but not polling (stopped), so nobody takes the dead holder's slot over.
    const head = join(o.dir, "ticket-000000000000001-0000000001-000000");
    writeFileSync(head, holder(process.pid, { command: "stopped" }));
    const waiting = take(o);
    await pause(200);
    expect(log.at(-1)).toContain(`(kill -9 ${process.pid}); this run never goes ahead`);
    expect(log.at(-1)).not.toContain(`kill -9 ${gone}`);
    rmSync(head);
    await waiting;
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
    expect(statSync(o.dir).isDirectory()).toBe(true);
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
