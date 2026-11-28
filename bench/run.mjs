// Runs the js-framework-benchmark duration benchmarks against dist/<framework>.
// Each sample is a fresh page: init, warmups, GC, CPU throttling, then one traced click.
// Duration is from the click event dispatch to the end of the last paint, as in the official runner.
//
//   node run.mjs [--runs 10] [--fw earkeep,react] [--bench 01,05]
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = fileURLToPath(new URL(".", import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const RUNS = Number(flag("runs", "10"));
const FRAMEWORKS = flag("fw", "vanilla,solid,svelte,vue,lit,react,earkeep").split(",");
const ONLY = flag("bench", "")?.split(",").filter(Boolean) ?? [];

// Page helpers, run inside the page.
const click = (page, selector) => page.evaluate((s) => document.querySelector(s).click(), selector);
const rowCount = (page) => page.evaluate(() => document.querySelectorAll("tbody tr").length);
const waitRows = (page, n) => page.waitForFunction((n) => document.querySelectorAll("tbody tr").length === n, n, { polling: 5 });
const cellText = (page, row, col) => page.evaluate(([r, c]) => document.querySelector(`tbody tr:nth-of-type(${r}) td:nth-of-type(${c})`)?.textContent?.trim(), [row, col]);
const waitText = (page, row, col, test) =>
  page.waitForFunction(
    ([r, c, t]) => {
      const text = document.querySelector(`tbody tr:nth-of-type(${r}) td:nth-of-type(${c})`)?.textContent?.trim() ?? "";
      return new Function("text", `return ${t}`)(text);
    },
    [row, col, test],
    { polling: 5 },
  );

const benchmarks = [
  {
    id: "01_run1k", label: "create rows", throttle: 1,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#run");
        await waitRows(page, 1000);
        await click(page, "#clear");
        await waitRows(page, 0);
      }
    },
    run: async (page) => { await click(page, "#run"); await waitRows(page, 1000); },
  },
  {
    id: "02_replace1k", label: "replace all rows", throttle: 1,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#run");
        await waitRows(page, 1000);
      }
    },
    async run(page) {
      const before = await cellText(page, 1, 1);
      await click(page, "#run");
      await waitText(page, 1, 1, `text !== ${JSON.stringify(before)} && text !== ""`);
    },
  },
  {
    id: "03_update10th1k_x16", label: "partial update", throttle: 4,
    async init(page) {
      await click(page, "#run");
      await waitRows(page, 1000);
      for (let i = 0; i < 3; i++) {
        await click(page, "#update");
        await waitText(page, 991, 2, `text.endsWith(${JSON.stringify(" !!!".repeat(i + 1))})`);
      }
    },
    async run(page) {
      await click(page, "#update");
      await waitText(page, 991, 2, `text.endsWith(${JSON.stringify(" !!!".repeat(4))})`);
    },
  },
  {
    id: "04_select1k", label: "select row", throttle: 4,
    async init(page) {
      await click(page, "#run");
      await waitRows(page, 1000);
      for (let i = 0; i < 5; i++) {
        await click(page, `tbody tr:nth-of-type(${i + 5}) td:nth-of-type(2) a`);
        await page.waitForFunction((i) => document.querySelector(`tbody tr:nth-of-type(${i + 5})`).className.includes("danger"), i, { polling: 5 });
      }
    },
    async run(page) {
      await click(page, "tbody tr:nth-of-type(2) td:nth-of-type(2) a");
      await page.waitForFunction(() => document.querySelector("tbody tr:nth-of-type(2)").className.includes("danger"), null, { polling: 5 });
    },
  },
  {
    id: "05_swap1k", label: "swap rows", throttle: 4,
    async init(page) {
      await click(page, "#run");
      await waitRows(page, 1000);
      for (let i = 0; i < 5; i++) {
        const before = await cellText(page, 2, 1);
        await click(page, "#swaprows");
        await waitText(page, 2, 1, `text !== ${JSON.stringify(before)}`);
      }
    },
    async run(page) {
      const before = await cellText(page, 2, 1);
      await click(page, "#swaprows");
      await waitText(page, 2, 1, `text !== ${JSON.stringify(before)}`);
    },
  },
  {
    id: "06_remove-one-1k", label: "remove row", throttle: 2,
    async init(page) {
      await click(page, "#run");
      await waitRows(page, 1000);
      for (let i = 0; i < 5; i++) {
        const n = await rowCount(page);
        await click(page, `tbody tr:nth-of-type(${5 - i + 4}) td:nth-of-type(3) a`);
        await waitRows(page, n - 1);
      }
    },
    async run(page) {
      const n = await rowCount(page);
      await click(page, "tbody tr:nth-of-type(4) td:nth-of-type(3) a");
      await waitRows(page, n - 1);
    },
  },
  {
    id: "07_create10k", label: "create many rows", throttle: 1,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#runlots");
        await waitRows(page, 10000);
        await click(page, "#clear");
        await waitRows(page, 0);
      }
    },
    run: async (page) => { await click(page, "#runlots"); await waitRows(page, 10000); },
  },
  {
    id: "08_create1k-after1k_x2", label: "append rows to large table", throttle: 1,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#run");
        await waitRows(page, 1000);
        await click(page, "#add");
        await waitRows(page, 2000);
        await click(page, "#clear");
        await waitRows(page, 0);
      }
      await click(page, "#run");
      await waitRows(page, 1000);
    },
    run: async (page) => { await click(page, "#add"); await waitRows(page, 2000); },
  },
  {
    id: "09_clear1k_x8", label: "clear rows", throttle: 4,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#run");
        await waitRows(page, 1000);
        await click(page, "#clear");
        await waitRows(page, 0);
      }
      await click(page, "#run");
      await waitRows(page, 1000);
    },
    run: async (page) => { await click(page, "#clear"); await waitRows(page, 0); },
  },
].filter((b) => !ONLY.length || ONLY.some((o) => b.id.startsWith(o)));

// Static server for dist/.
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((req, res) => {
  let path = normalize(join(here, "dist", decodeURIComponent(new URL(req.url, "http://x").pathname)));
  if (existsSync(path) && statSync(path).isDirectory()) path = join(path, "index.html");
  if (!path.startsWith(join(here, "dist")) || !existsSync(path)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" });
  res.end(readFileSync(path));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

function duration(trace) {
  const events = JSON.parse(trace.toString()).traceEvents;
  const clicks = events.filter((e) => e.name === "EventDispatch" && e.args?.data?.type === "click");
  if (!clicks.length) throw new Error("no click in the trace");
  const start = clicks[0].ts;
  // The rendering work the click caused. Idle frames only emit Commit, so they do not count.
  const RENDER = new Set(["UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize"]);
  const paints = events.filter((e) => RENDER.has(e.name) && e.ts >= start);
  if (!paints.length) throw new Error("no rendering after the click");
  const end = Math.max(...paints.map((e) => e.ts + (e.dur ?? 0)));
  let script = 0;
  for (const e of events) {
    if (e.ts >= start && e.ts <= end && e.ph === "X" && (e.name === "FunctionCall" || e.name === "EvaluateScript" || e.name === "EventDispatch" || e.name === "TimerFire" || e.name === "FireAnimationFrame" || e.name === "RunMicrotasks") && e.dur) {
      script += e.dur;
    }
  }
  return { total: (end - start) / 1000, script: script / 1000 };
}

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--js-flags=--expose-gc", "--disable-extensions", "--no-first-run", "--disable-gpu-vsync", "--disable-frame-rate-limit"] });
const results = {};
for (const bench of benchmarks) {
  results[bench.id] = {};
  for (const fw of FRAMEWORKS) {
    const samples = [];
    for (let run = 0; run < RUNS; run++) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`${base}/${fw}/`);
      await page.waitForSelector("#run");
      await bench.init(page);
      const cdp = await page.context().newCDPSession(page);
      await page.evaluate(() => window.gc?.());
      if (bench.throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: bench.throttle });
      await browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline"] });
      await bench.run(page);
      await page.waitForTimeout(80);
      const trace = await browser.stopTracing();
      if (bench.throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      if (errors.length) throw new Error(`${fw} ${bench.id}: ${errors.join("\n")}`);
      samples.push(duration(trace));
      await page.close();
    }
    const totals = samples.map((s) => s.total).sort((a, b) => a - b);
    const scripts = samples.map((s) => s.script).sort((a, b) => a - b);
    const median = (xs) => (xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2);
    results[bench.id][fw] = { median: median(totals), mean: totals.reduce((a, b) => a + b, 0) / totals.length, script: median(scripts), samples: totals };
    process.stderr.write(`${bench.id.padEnd(24)} ${fw.padEnd(8)} ${median(totals).toFixed(1).padStart(7)} ms (script ${median(scripts).toFixed(1)})\n`);
  }
}
await browser.close();
server.close();

// Table: median total ms, and each framework's slowdown against the fastest, with the geometric mean.
const pad = (s, n) => String(s).padStart(n);
const lines = [];
lines.push(`${"benchmark".padEnd(28)}${FRAMEWORKS.map((f) => pad(f, 16)).join("")}`);
const ratios = Object.fromEntries(FRAMEWORKS.map((f) => [f, []]));
for (const bench of benchmarks) {
  const row = results[bench.id];
  const best = Math.min(...FRAMEWORKS.map((f) => row[f].median));
  lines.push(`${`${bench.label} (${bench.throttle}x)`.padEnd(28)}${FRAMEWORKS.map((f) => {
    const ratio = row[f].median / best;
    ratios[f].push(ratio);
    return pad(`${row[f].median.toFixed(1)} (${ratio.toFixed(2)})`, 16);
  }).join("")}`);
}
lines.push(`${"geometric mean".padEnd(28)}${FRAMEWORKS.map((f) => pad(Math.exp(ratios[f].reduce((a, r) => a + Math.log(r), 0) / ratios[f].length).toFixed(2), 16)).join("")}`);
console.log(lines.join("\n"));
mkdirSync(join(here, "results"), { recursive: true });
const file = join(here, "results", `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify({ runs: RUNS, frameworks: FRAMEWORKS, results, table: lines }, null, 2));
console.log(`\n${file}`);
