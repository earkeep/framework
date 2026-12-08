import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { ensureChrome } from "./src/server/chrome.ts";

// The machine's one headless Chrome (src/server/chrome.ts), shared with every other run.
const wsEndpoint = await ensureChrome();

export default defineConfig({
  test: {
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
      "test/app/vite.config.ts",
      // The same suite in a real browser (the installed Chrome).
      {
        extends: "test/app/vite.config.ts",
        root: "test/app",
        test: {
          name: "browser",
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
