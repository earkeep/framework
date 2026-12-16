import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { ensureChrome } from "./src/server/chrome.ts";
import earkeep from "./src/vite/index.ts";
import ShardSequencer from "./test/shard_sequencer.ts";

// Merging the shards' blobs (CI's framework-coverage job) runs no test, so it needs no browser.
const merging = process.argv.some((arg) => arg.startsWith("--merge-reports"));

// The machine's one headless Chrome (src/server/chrome.ts), shared with every other run.
const wsEndpoint = merging ? "" : await ensureChrome();

// Vitest defaults to one worker per core less one. The build tests type-check whole projects and run Vite builds, and
// the browser project drives Chrome: nine of them at once on ten cores, beside the user's app and other agents' runs,
// push each test past its timeout while it passes alone. A third of the cores (EARKEEP_TEST_WORKERS overrides) is
// what the suite needs to finish about as fast and not starve itself.
const maxWorkers = Number(process.env.EARKEEP_TEST_WORKERS) || Math.max(2, Math.floor(availableParallelism() / 3));

// The runtimes project builds the server renderer's test app, runs it in Node, Bun and workerd and hydrates it in Chrome. It is
// opt in, so the everyday loop and the coverage run need none of those runtimes; the pre-commit hook runs it whenever the
// framework changes. Naming the project on the command line (`npm run test:runtimes` is `vitest run --project ssr-runtimes`,
// the same in every shell) turns it on; `EARKEEP_RUNTIMES=1` does too.
const runtimes =
  process.env.EARKEEP_RUNTIMES === "1" || process.argv.some((arg) => arg === "ssr-runtimes" || arg === "--project=ssr-runtimes");

export default defineConfig({
  test: {
    maxWorkers,
    // `--shard=i/N` (CI splits the suite across jobs) balances by what each file costs: test/shard_sequencer.ts.
    sequence: { sequencer: ShardSequencer },
    // One suite run on the machine at a time, so parallel runs do not fail each other on timing (test/run_slot.ts).
    globalSetup: ["test/run_slot.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.d.ts"],
      reporter: ["text", "json-summary"],
      reportOnFailure: true,
      // Every statement, branch, function and line: what a change adds comes with the test that runs it.
      // Enforced by the pre-commit hook when the framework changes (.githooks/pre-commit).
      // A shard (`--shard`, CI) covers only its share of the files, so the thresholds are held on the merged run instead
      // (`--merge-reports`, which takes no `--shard`): see the framework-coverage job in tests.yml.
      thresholds: process.argv.some((arg) => arg.startsWith("--shard"))
        ? undefined
        : { statements: 100, branches: 100, functions: 100, lines: 100 },
    },
    projects: [
      // The black-box suite in happy-dom.
      { extends: "test/app/vite.config.ts", root: "test/app", test: { name: "app", maxWorkers } },
      // The same suite in a real browser (the installed Chrome).
      {
        extends: "test/app/vite.config.ts",
        root: "test/app",
        test: {
          name: "browser",
          // Pages open at once in the shared Chrome: capped like the workers, and Vitest refuses groups that differ.
          maxWorkers,
          environment: undefined,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ connectOptions: { wsEndpoint } }),
            instances: [{ browser: "chromium" }],
            screenshotFailures: false,
          },
        },
      },
      // Wiring and component rules reported by `vite build`.
      {
        test: {
          name: "build",
          environment: "node",
          include: ["test/build/**/*.test.ts"],
          // Only a ceiling: these tests wait on the events they need (test/build/helpers.ts `waitUntil`, whose ceiling is below this).
          testTimeout: 120_000,
        },
      },
      // The server renderer (src/ssr): the server DOM, the window and the renderer's parts, on their own.
      {
        test: { name: "ssr-unit", environment: "node", include: ["test/ssr/*.test.ts"], setupFiles: ["src/ssr/install.ts"] },
      },
      // A framework app, built by the framework's plugin, rendered in process.
      {
        root: "test/ssr/app",
        plugins: [earkeep({ gallery: false, external: ["AsyncLateViewModel", "BoundFormViewModel"] })],
        test: {
          name: "ssr-app",
          environment: "node",
          include: ["../render/*.test.ts"],
          setupFiles: ["../../../src/ssr/install.ts"],
          testTimeout: 30_000,
        },
      },
      // The app built for the server, run in Bun and workerd, and hydrated in Chrome (opt in, see `runtimes`).
      ...(runtimes
        ? [
            {
              test: {
                name: "ssr-runtimes",
                environment: "node" as const,
                include: ["test/ssr/runtimes/*.test.ts"],
                testTimeout: 60_000,
                hookTimeout: 120_000,
              },
            },
          ]
        : []),
    ],
  },
});
