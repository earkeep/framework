/**
 * One suite run at a time on the machine. The suite launches Chrome (the browser project, screenshots, the
 * gallery) and times renders in microtasks; several runs at once (parallel agents, a pre-commit hook beside a
 * test run) starve each other and fail on timing alone. Each run claims a slot, a file describing its holder
 * (pid, process start time, working folder, command, start), and waits while all slots are held.
 *
 * - The folder is /tmp/earkeep-test-slots-<uid> (the temp folder on Windows), never derived from TMPDIR or HOME,
 *   which differ between a shell, an ssh session, cron, a git hook and an agent's sandbox.
 * - Waiting is first come, first served: a waiter files a ticket named by the time it came, and only the lowest
 *   tickets try for a slot.
 * - A slot or ticket is live while its process is: the pid is alive and has the start time recorded beside it,
 *   which a reused pid does not. Age decides nothing for a live process (Node's timers stop while a laptop
 *   sleeps), only for a slot file that cannot be read at all (an older format), which goes stale after 20 minutes.
 *   Two waiters taking over a dead slot at once cannot both win.
 * - A waiter says who holds the slot and for how long, again every five minutes, so a stuck queue is visible; after
 *   thirty minutes it says so louder and names the process to stop. It never runs without a slot.
 * - Watch mode claims nothing: a session that stays open for hours would block every other run.
 *
 * EARKEEP_TEST_SLOTS sets how many runs may go at once (default 1). Used as a Vitest globalSetup, here and in
 * packages/framework-ssr, which keeps its own copy so each package stays splittable.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

export interface SlotOptions {
  dir: string;
  slots: number;
  /** A slot file that cannot be read is stale after this long. */
  staleMs: number;
  /** How often a waiter repeats who holds the slot. */
  tellMs: number;
  /** After waiting this long, the repeated message gets louder. */
  warnMs: number;
  pollMs: number;
  log: (message: string) => void;
}

interface Holder {
  pid: number;
  /** The process's start time, `ps -o lstart=`; where it cannot be read, nothing. */
  start?: string;
  cwd: string;
  command: string;
  since: number;
}

export const defaults = (): SlotOptions => ({
  // Not the temp folder of the environment: callers with another TMPDIR must meet in the same place. Per user, so
  // another user's files are never in the way. EARKEEP_TEST_SLOT_DIR is for the tests.
  dir:
    process.env.EARKEEP_TEST_SLOT_DIR ||
    join(process.platform === "win32" ? tmpdir() : "/tmp", `earkeep-test-slots-${[process.getuid?.()].join("")}`),
  slots: Math.max(1, Number(process.env.EARKEEP_TEST_SLOTS) || 1),
  staleMs: 20 * 60_000,
  tellMs: 5 * 60_000,
  warnMs: 30 * 60_000,
  pollMs: 1000,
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

/** What the system says of a process: when it started (in one locale and zone, whoever asks: a shell, cron and a git
 * hook differ in both) and whether it is a zombie, a process that was killed but not yet reaped by its parent, which
 * still answers `kill -0`. Nothing where that cannot be read (Windows, a vanished process). */
function inspect(pid: number): { start?: string; zombie: boolean } | undefined {
  if (process.platform === "win32") return undefined;
  try {
    // Linux: the start in ticks since boot never changes, where `ps` derives a date from the wall clock, which a
    // time sync moves by a second over a long run. State is field 3, start field 22, counted after the command's
    // closing parenthesis.
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    if (fields[19]) return { start: `ticks ${fields[19]}`, zombie: fields[0] === "Z" };
  } catch {
    // No /proc: ask ps.
  }
  try {
    const out = execFileSync("ps", ["-o", "stat=,lstart=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    }).trim();
    const [state, ...start] = out.split(/\s+/);
    return out ? { start: start.join(" ") || undefined, zombie: state.startsWith("Z") } : undefined;
  } catch {
    return undefined;
  }
}

/** When the process started, as `inspect` reads it. */
export const startOf = (pid: number) => inspect(pid)?.start;

/** Whether the process that wrote this is still the one running: its pid is alive, is not a zombie, and has the
 * start time it had then (a pid reused after a kill does not). Without a start time on either side, the pid alone
 * decides. */
export function live(holder: Holder): boolean {
  if (!alive(holder.pid)) return false;
  // Without a start time (Windows) a reused pid cannot be told apart: a run is taken to be over after six hours.
  if (holder.start === undefined && Date.now() - holder.since > 6 * 3_600_000) return false;
  const now = inspect(holder.pid);
  if (now?.zombie) return false;
  return holder.start === undefined || now?.start === undefined || now.start === holder.start;
}

const readText = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

/** A holder, or nothing for what is not one (empty, half written, or an older format that was a bare pid). */
const parse = (text: string): Holder | undefined => {
  try {
    const value = JSON.parse(text);
    return value && typeof value.pid === "number" ? value : undefined;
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

let counter = 0;

/** True when this run now holds the slot; otherwise the file is left to whoever holds it, or taken over when its
 * holder is gone. The file appears whole or not at all: it is written aside and linked into place, which fails
 * while the slot exists. */
function tryClaim(file: string, me: Holder, staleMs: number): boolean {
  const aside = `${file}.${process.pid}.${counter++}.new`;
  writeFileSync(aside, JSON.stringify(me));
  try {
    linkSync(aside, file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  } finally {
    rmSync(aside, { force: true });
  }
  const seen = statSync(file, { throwIfNoEntry: false });
  if (!seen) return false;
  const text = readText(file);
  const owner = parse(text);
  // What cannot be read is nobody's we can ask: it goes stale by age.
  if (owner ? !live(owner) : Date.now() - seen.mtimeMs > staleMs) takeOver(file, text);
  return false;
}

/** The live waiters that came before this one, in order (dead tickets are removed on the way). */
function ahead(dir: string, mine: string): Holder[] {
  const waiting: Holder[] = [];
  for (const name of readdirSync(dir)
    .filter((n) => n.startsWith("ticket-") && n < mine)
    .sort()) {
    const holder = read(join(dir, name));
    if (holder && live(holder)) waiting.push(holder);
    else rmSync(join(dir, name), { force: true });
  }
  return waiting;
}

/** Whole or not at all: written aside, then renamed over the name. */
function writeWhole(file: string, text: string) {
  // Not named like a ticket, or a waiter behind would read it half written and remove it.
  const aside = join(dirname(file), `.new-${basename(file)}.${process.pid}.${counter++}`);
  writeFileSync(aside, text);
  renameSync(aside, file);
}

/** The folder is the user's own and closed to others: in a shared /tmp another user could have made it first and
 * plant a slot of their own. A folder of the user's own that is open to others (made by an older version) is closed. */
function ensurePrivate(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const uid = process.getuid?.();
  if (uid === undefined) return;
  const stat = lstatSync(dir);
  if (stat.uid !== uid) throw new Error(`${dir} belongs to another user; remove it and try again.`);
  if (stat.mode & 0o077) chmodSync(dir, 0o700);
}

/** Waits for a slot, in order of arrival; resolves with the function that releases it. */
export async function acquire(options: SlotOptions): Promise<() => void> {
  const { dir, slots, staleMs, tellMs, warnMs, pollMs, log } = options;
  ensurePrivate(dir);
  const me: Holder = {
    pid: process.pid,
    start: startOf(process.pid),
    cwd: process.cwd(),
    command: process.argv.slice(1).join(" "),
    since: Date.now(),
  };
  const files = Array.from({ length: slots }, (_, i) => join(dir, `slot-${i}`));
  const name = `ticket-${String(me.since).padStart(15, "0")}-${String(process.pid).padStart(10, "0")}-${String(counter++).padStart(6, "0")}`;
  const ticket = join(dir, name);
  let toldAt = 0;
  let held: string | undefined;
  let claim = me;
  try {
    while (!held) {
      // A ticket another waiter took for dead (read while half written) is filed again, keeping its place.
      if (!read(ticket)) writeWhole(ticket, JSON.stringify(me));
      const waiting = ahead(dir, name);
      // Its own start is when it took the slot, not when it began to wait.
      claim = { ...me, since: Date.now() };
      if (waiting.length < slots) held = files.find((file) => tryClaim(file, claim, staleMs));
      if (held) break;
      const waited = Date.now() - me.since;
      if (!toldAt || Date.now() - toldAt >= tellMs) {
        toldAt = Date.now();
        // A holder that is gone is no one to stop: the blocker is then the unreadable slot or the head of the queue.
        const holders = files.map((f) => read(f)).filter((h): h is Holder => h !== undefined && live(h));
        const unreadable = files.filter((f) => existsSync(f) && !read(f));
        // Who holds the slot, and who is queued before this run: the first of those is stuck when the holders are gone.
        const who = [
          ...holders.map((h) => describe("", h)),
          ...unreadable.map((f) => `${f} (unreadable)`),
          ...waiting.map((h) => `${describe("", h)} (queued before this run)`),
        ];
        // Who to stop: a holder; failing that the unreadable slot is the blocker; failing that the first waiter, stuck.
        const stop = holders.length
          ? `kill -9 ${holders.map((h) => h.pid).join(" ")}`
          : unreadable.length
            ? `remove ${unreadable.join(" ")}`
            : waiting.length
              ? `kill -9 ${waiting[0].pid}`
              : "";
        log(
          waited > warnMs
            ? `Still waiting for another test run after ${minutes(waited)} (${dir}). Ahead: ${who.join("; ") || "nothing readable"}. If that run is hung, stop it` +
                `${stop ? ` (${stop})` : ""}; this run never goes ahead without a slot.`
            : `Waiting for another test run to finish (${dir}; EARKEEP_TEST_SLOTS=${slots}). Ahead: ${who.join("; ") || "nothing readable"}`,
        );
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  } finally {
    rmSync(ticket, { force: true });
  }
  const file = held;
  const release = () => {
    process.off("exit", release);
    const holder = read(file);
    if (holder?.pid === process.pid && holder.since === claim.since) rmSync(file, { force: true });
  };
  process.once("exit", release);
  return release;
}

export default async function setup(project?: { vitest?: { config?: { watch?: boolean } } }): Promise<() => void> {
  // A watch session stays for hours: it must not hold the machine's slot.
  if (project?.vitest?.config?.watch) return () => {};
  return acquire(defaults());
}
