// Run by Node (with --expose-gc) and Bun: the leak check (leak_core.mjs), with how the heap grew.
// argv: <server module> <client index.html> <rounds> <pages per round>
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { leakCheck } from "./leak_core.mjs";

const [server, index, rounds, perRound] = process.argv.slice(2);
const gc = () => (typeof Bun !== "undefined" ? Bun.gc(true) : globalThis.gc());
const check = leakCheck(
  await import(pathToFileURL(server).href),
  readFileSync(index, "utf8"),
  gc,
  readFileSync(join(dirname(index), "earkeep-resume.json"), "utf8"),
);
await check.warm(Number(perRound));
const before = process.memoryUsage().heapUsed;
for (let i = 0; i < Number(rounds); i++) await check.round(Number(perRound));
const report = await check.report();
process.stdout.write(JSON.stringify({ ...report, growth: process.memoryUsage().heapUsed - before }));
