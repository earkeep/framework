/** Screenshots of gallery stories (src/server/screenshot.ts). */
import { describe, it, expect, afterAll } from "vitest";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { screenshot } from "../../src/server/screenshot.ts";
import { cleanup, framework, nodeModules, writeFile, writeProject } from "./helpers.ts";

afterAll(() => cleanup());

describe("screenshots", () => {
  it("collects page errors while rendering a story", async () => {
    const root = writeProject({});
    cpSync(join(import.meta.dirname, "../app/src"), join(root, "src"), {
      recursive: true,
      filter: (from) => !from.endsWith("private_state.ts"),
    });
    cpSync(join(import.meta.dirname, "../app/index.html"), join(root, "index.html"));
    symlinkSync(nodeModules, join(root, "node_modules"));
    mkdirSync(join(root, "src/ui"), { recursive: true });
    writeFileSync(
      join(root, "src/ui/Noisy.stories.ts"),
      `
import type { Meta, UIStory } from "@earkeep/framework/gallery";
import { TagChip, type TagChipProps } from "./tag_chip";
export default { title: "UI/Noisy", component: TagChip } satisfies Meta<typeof TagChip>;
export const Loud: UIStory<TagChipProps> = { props: { label: "loud" }, play: () => void setTimeout(() => { throw new Error("late failure"); }) };
export const Fails: UIStory<TagChipProps> = {
  props: { label: "fails" },
  play: () => {
    queueMicrotask(() => { throw new Error("thrown on the page"); });
    throw new Error("the story broke");
  },
};
`,
    );
    writeFile(
      root,
      "vite.config.ts",
      `
import { defineConfig } from "vite";
import earkeep from ${JSON.stringify(`${framework}vite/index.ts`)};
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@earkeep\\/framework$/, replacement: ${JSON.stringify(`${framework}index.ts`)} },
      { find: /^@earkeep\\/framework\\/(.*)$/, replacement: ${JSON.stringify(framework)} + "$1.ts" },
    ],
  },
  plugins: [earkeep({ external: ["asyncinject/*", "templates/*", "jsx/*", "lifetimes/*"] })],
});`,
    );
    const file = await screenshot({ story: "UI/Noisy/Loud", picks: {}, root });
    expect(readFileSync(file).subarray(1, 4).toString()).toBe("PNG");
    // A story that fails says so, with what was thrown on the page.
    await expect(screenshot({ story: "UI/Noisy/Fails", picks: {}, root })).rejects.toThrow(
      /Could not render UI\/Noisy\/Fails: [\s\S]*thrown on the page/,
    );
  }, 90_000);
});
