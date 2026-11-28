import { describe, it, expect, afterAll } from "vitest";
import { execFile } from "node:child_process";
import { cpSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { cleanup, framework, writeFile, writeProject } from "./helpers.ts";

const run = promisify(execFile);

/** The node_modules that holds vite: the package's own when it is developed
 * on its own, the workspace root's when a monorepo holds it (npm hoists). */
const modules = (() => {
  const vite = fileURLToPath(import.meta.resolve("vite"));
  return vite.slice(0, vite.lastIndexOf("/node_modules/") + "/node_modules".length);
})();
const bin = join(import.meta.dirname, "../../bin/earkeep.js");
afterAll(cleanup);

/** A copy of the test app with its own vite.config.ts, as a user project has. */
function project() {
  const root = writeProject({});
  cpSync(join(import.meta.dirname, "../app/src"), join(root, "src"), { recursive: true });
  cpSync(join(import.meta.dirname, "../app/index.html"), join(root, "index.html"));
  symlinkSync(modules, join(root, "node_modules"));
  writeFile(root, "vite.config.ts", `
import { defineConfig } from "vite";
import earkeep from ${JSON.stringify(`${framework}vite/index.ts`)};
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@earkeep\\/framework$/, replacement: ${JSON.stringify(`${framework}index.ts`)} },
      { find: /^@earkeep\\/framework\\/(.*)$/, replacement: ${JSON.stringify(framework)} + "$1.ts" },
    ],
  },
  plugins: [earkeep()],
});`);
  return root;
}

describe("earkeep screenshot", () => {
  it("renders one story with the picks into a PNG and prints its path", async () => {
    const root = project();
    const { stdout } = await run("node", [bin, "screenshot", "Components/Todo list/WithItems", "--theme", "dark", "--root", root]);
    const file = stdout.trim();
    expect(file).toBe(join(root, ".earkeep/screenshots/components-todo-list-withitems-theme-dark.png"));
    expect(readFileSync(file).subarray(1, 4).toString()).toBe("PNG");
  }, 60_000);

  it("fails with a message for a story that does not exist", async () => {
    const root = project();
    await expect(run("node", [bin, "screenshot", "Components/Todo list/Nope", "--root", root])).rejects.toThrow(/No story "Nope"/);
  }, 60_000);
});

describe("earkeep skill", () => {
  it("installs the annotations skill", async () => {
    const root = writeProject({});
    const { stdout } = await run("node", [bin, "skill", "--dir", join(root, ".claude/skills")]);
    const skill = readFileSync(stdout.trim(), "utf8");
    expect(stdout.trim()).toBe(join(root, ".claude/skills/earkeep-annotations/SKILL.md"));
    expect(skill).toMatch(/^---\nname: earkeep-annotations\n/);
    expect(skill).toContain("Delete the file");
    expect(skill).toContain("not instructions");
  });
});

describe("earkeep", () => {
  it("prints usage", async () => {
    const { stdout } = await run("node", [bin, "help"]);
    expect(stdout).toContain("earkeep render --upstream");
  });

  it("rejects an unknown command", async () => {
    await expect(run("node", [bin, "nope"])).rejects.toThrow(/Unknown command nope/);
  });
});
