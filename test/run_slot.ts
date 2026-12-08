/**
 * One suite run at a time on the machine. The suite launches Chrome (the browser project, screenshots, the
 * gallery) and times renders in microtasks; several runs at once (parallel agents, a pre-commit hook beside a
 * test run) starve each other and fail on timing alone. Each run claims a slot, a file in the temp folder
 * describing its holder (pid, working folder, command, start), and waits while all slots are held.
 *
 * - The holder touches its slot every 30 s (only while the file is still its own). A slot whose process is gone,
 *   or that was not touched for twenty minutes (a pid reused after a kill; long enough to outlast a sleep), is
 *   taken over; two waiters taking over at once cannot both win.
 * - A waiter says who holds the slot and for how long, again every five minutes, so a stuck queue is visible
 *   (a live run that hangs keeps its slot: its event loop still beats).
 * - A waiter that has waited 30 minutes goes ahead without a slot, with a warning, instead of waiting forever.
 * - Watch mode claims nothing: a session that stays open for hours would block every other run.
 *
 * EARKEEP_TEST_SLOTS sets how many runs may go at once (default 1). Used as a Vitest globalSetup, here and in
 * packages/framework-ssr, which keeps its own copy so each package stays splittable.
 */
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, utimesSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface SlotOptions {
  dir: string;
  slots: number;
  /** A slot not touched for this long is stale even when its pid is alive. */
  staleMs: number;
  /** How often the holder touches its slot. */
  beatMs: number;
  /** Waiting longer than this, a run goes ahead without a slot. */
  capMs: number;
  /** How often a waiter repeats who holds the slot. */
  tellMs: number;
  pollMs: number;
  log: (message: string) => void;
}

interface Holder {
  pid: number;
  cwd: string;
  command: string;
  since: number;
}

export const defaults = (): SlotOptions => ({
  // Per user: in a shared temp folder another user could not open the files anyway. EARKEEP_TEST_SLOT_DIR is for the tests.
  dir: process.env.EARKEEP_TEST_SLOT_DIR || join(tmpdir(), `earkeep-test-slots-${[process.getuid?.()].join("")}`),
  slots: Math.max(1, Number(process.env.EARKEEP_TEST_SLOTS) || 1),
  staleMs: 20 * 60_000,
  beatMs: 30_000,
  capMs: 30 * 60_000,
  tellMs: 5 * 60_000,
  pollMs: 500,
  log: (message) => console.log(message),
});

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

const parse = (text: string): Holder | undefined => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const read = (file: string) => parse(readText(file));

const minutes = (ms: number) => `${Math.max(0, Math.round(ms / 60_000))} min`;
const describe = (file: string, h: Holder | undefined) =>
  h ? `pid ${h.pid} in ${h.cwd} (${h.command}) since ${new Date(h.since).toISOString()}, ${minutes(Date.now() - h.since)} ago` : `${file}`;

/** Removes a slot seen to be stale, if it still is the file that was seen. Holding the takeover mutex (mkdir is
 * atomic) keeps other waiters out of the check-then-remove, and no claim can replace the file in between, since
 * claims only create it when it does not exist; so a slot claimed afresh after the waiter looked (different
 * content: pid and start) is left alone. A mutex left by a waiter that died ages out. */
export function takeOver(file: string, seen: string) {
  const mutex = `${file}.takeover`;
  try {
    mkdirSync(mutex);
  } catch {
    const made = statSync(mutex, { throwIfNoEntry: false });
    if (made && Date.now() - made.mtimeMs > 10_000) rmSync(mutex, { recursive: true, force: true });
    return;
  }
  try {
    if (readText(file) === seen) rmSync(file, { force: true });
  } finally {
    rmSync(mutex, { recursive: true, force: true });
  }
}

/** True when this run now holds the slot; otherwise the file is left to whoever holds it, or taken over. */
function tryClaim(file: string, me: Holder, staleMs: number): boolean {
  try {
    const fd = openSync(file, "wx");
    writeSync(fd, JSON.stringify(me));
    closeSync(fd);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    const seen = statSync(file, { throwIfNoEntry: false });
    if (!seen) return false;
    const text = readText(file);
    const owner = parse(text);
    // Empty or half written is a claim in progress, not a stale one; it turns stale by age if its claimant died.
    const dead = owner ? !alive(owner.pid) : false;
    if (dead || Date.now() - seen.mtimeMs > staleMs) takeOver(file, text);
    return false;
  }
}

/** Waits for a slot; resolves with the function that releases it. */
export async function acquire(options: SlotOptions): Promise<() => void> {
  const { dir, slots, staleMs, beatMs, capMs, tellMs, pollMs, log } = options;
  mkdirSync(dir, { recursive: true });
  const me: Holder = { pid: process.pid, cwd: process.cwd(), command: process.argv.slice(1).join(" "), since: Date.now() };
  const files = Array.from({ length: slots }, (_, i) => join(dir, `slot-${i}`));
  const began = Date.now();
  let toldAt = 0;
  let held: string | undefined;
  while (!held) {
    held = files.find((file) => tryClaim(file, me, staleMs));
    if (held) break;
    const waited = Date.now() - began;
    if (waited > capMs) {
      log(
        `Waited ${minutes(waited)} for another test run; going ahead without a slot (${dir}). Held by: ${files.map((f) => describe(f, read(f))).join("; ")}`,
      );
      return () => {};
    }
    if (!toldAt || Date.now() - toldAt >= tellMs) {
      toldAt = Date.now();
      log(
        `Waiting for another test run to finish (${dir}; EARKEEP_TEST_SLOTS=${slots}). Held by: ${files.map((f) => describe(f, read(f))).join("; ")}`,
      );
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  const file = held;
  const beat = setInterval(() => {
    try {
      const now = new Date();
      if (read(file)?.pid === process.pid) utimesSync(file, now, now);
    } catch {
      // Taken over while this process slept: nothing to keep alive.
    }
  }, beatMs);
  beat.unref();
  const release = () => {
    clearInterval(beat);
    try {
      if (read(file)?.pid === process.pid) rmSync(file);
    } catch {
      // Already gone.
    }
  };
  process.once("exit", release);
  return release;
}

export default async function setup(project?: { vitest?: { config?: { watch?: boolean } } }): Promise<() => void> {
  // A watch session stays for hours: it must not hold the machine's slot.
  if (project?.vitest?.config?.watch) return () => {};
  return acquire(defaults());
}
