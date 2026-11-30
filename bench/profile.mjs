// CPU profile of one benchmark step: node profile.mjs <framework> <benchmark prefix> [runs]
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { benchmarks } from "./benchmarks.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const [fw = "earkeep", prefix = "01", runs = "5"] = process.argv.slice(2);
const bench = benchmarks.find((b) => b.id.startsWith(prefix));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((req, res) => {
  let path = normalize(join(here, "dist", decodeURIComponent(new URL(req.url, "http://x").pathname)));
  if (existsSync(path) && statSync(path).isDirectory()) path = join(path, "index.html");
  if (!existsSync(path)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" });
  res.end(readFileSync(path));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--js-flags=--expose-gc"] });
const self = new Map();
let total = 0;
for (let run = 0; run < Number(runs); run++) {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/${fw}/`);
  await page.waitForSelector("#run");
  await bench.init(page);
  await page.evaluate(() => window.gc?.());
  await page.waitForTimeout(50);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 25 });
  await cdp.send("Profiler.start");
  await bench.run(page);
  const { profile } = await cdp.send("Profiler.stop");
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const dt = profile.timeDeltas;
  for (let i = 0; i < profile.samples.length; i++) {
    const node = byId.get(profile.samples[i]);
    const cf = node.callFrame;
    if (cf.functionName === "(idle)" || cf.functionName === "(program)") continue;
    const key = `${cf.functionName || "(anonymous)"} ${cf.url.split("/").pop()}:${cf.lineNumber + 1}:${cf.columnNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + dt[i] / 1000);
    total += dt[i] / 1000;
  }
  await page.close();
}
await browser.close();
server.close();
console.log(`${fw} ${bench.id}: ${(total / Number(runs)).toFixed(2)} ms of samples per run`);
for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25))
  console.log(`${(v / Number(runs)).toFixed(2).padStart(7)} ms  ${k}`);
