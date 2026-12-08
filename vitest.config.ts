import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { ensureChrome } from "./src/server/chrome.ts";

// The machine's one headless Chrome (src/server/chrome.ts), shared with every other run.
const wsEndpoint = await ensureChrome();

// Vitest defaults to one worker per core less one. The build tests type-check whole projects and run Vite builds, and
// the browser project drives Chrome: nine of them at once on ten cores, beside the user's app and other agents' runs,
// push each test past its timeout while it passes alone. A third of the cores (EARKEEP_TEST_WORKERS overrides) is
// what the suite needs to finish about as fast and not starve itself.
const maxWorkers = Number(process.env.EARKEEP_TEST_WORKERS) || Math.max(2, Math.floor(availableParallelism() / 3));

export default defineConfig({
  test: {
    maxWorkers,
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
      thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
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
          testTimeout: 30_000,
        },
      },
    ],
  },
});
