/**
 * One suite run at a time on the machine. The suite launches Chrome (the browser project, screenshots, the
 * gallery) and times renders in microtasks; several runs at once (parallel agents, a pre-commit hook beside a
 * test run) starve each other and fail on timing alone. Each run claims a slot, a file in the temp folder holding
 * its pid, and waits while all slots are held. A slot whose process is gone is taken over.
 *
 * EARKEEP_TEST_SLOTS sets how many runs may go at once (default 1). Used as a Vitest globalSetup, here and in
 * packages/framework-ssr, which keeps its own copy so each package stays splittable.
 */
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = join(tmpdir(), "earkeep-test-slots");
const slots = Math.max(1, Number(process.env.EARKEEP_TEST_SLOTS) || 1);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

function tryClaim(file: string): boolean {
  try {
    const fd = openSync(file, "wx");
    writeSync(fd, String(process.pid));
    closeSync(fd);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    let owner = NaN;
    try {
      owner = Number(readFileSync(file, "utf8"));
    } catch {
      return false;
    }
    // A run killed before its teardown leaves its slot behind: take it over.
    if (owner && !alive(owner)) {
      try {
        unlinkSync(file);
      } catch {
        // Another waiter took it over first.
      }
    }
    return false;
  }
}

export default async function setup(): Promise<() => void> {
  mkdirSync(dir, { recursive: true });
  let held: string | undefined;
  let told = false;
  while (!held) {
    for (let i = 0; i < slots && !held; i++) {
      const file = join(dir, `slot-${i}`);
      if (tryClaim(file)) held = file;
    }
    if (held) break;
    if (!told) {
      console.log(`Waiting for another test run to finish (${dir}; EARKEEP_TEST_SLOTS=${slots})…`);
      told = true;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const release = () => {
    try {
      if (Number(readFileSync(held!, "utf8")) === process.pid) unlinkSync(held!);
    } catch {
      // Already gone.
    }
  };
  process.once("exit", release);
  return release;
}
