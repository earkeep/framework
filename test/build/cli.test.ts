import { describe, it, expect, afterAll, afterEach, vi } from "vitest";
import { execFile } from "node:child_process";
import { cpSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { main, parseArgs } from "../../src/cli.ts";
import { cleanup, framework, nodeModules, writeFile, writeProject } from "./helpers.ts";

const run = promisify(execFile);

const bin = join(import.meta.dirname, "../../bin/earkeep.js");
afterAll(cleanup);
afterEach(() => void vi.restoreAllMocks());

/** Run the command in this process, returning its exit code and what it printed. */
async function earkeep(...argv: string[]) {
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((m: string) => void out.push(m));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const code = await main(argv);
  return { code, stdout: out.join("\n") };
}

/** A copy of the test app with its own vite.config.ts, as a user project has. */
function project(plugins = '[earkeep({ external: ["asyncinject/*", "templates/*", "jsx/*", "lifetimes/*"] })]') {
  const root = writeProject({});
  cpSync(join(import.meta.dirname, "../app/src"), join(root, "src"), {
    recursive: true,
    filter: (from) => !from.endsWith("private_state.ts"),
  });
  cpSync(join(import.meta.dirname, "../app/index.html"), join(root, "index.html"));
  symlinkSync(nodeModules, join(root, "node_modules"));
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
  plugins: ${plugins},
});`,
  );
  return root;
}

describe("earkeep screenshot", () => {
  it("renders one story with the picks into a PNG and prints its path", async () => {
    const root = project();
    const { code, stdout } = await earkeep("screenshot", "Components/Todo list/WithItems", "--theme", "dark", "--root", root);
    expect(code).toBe(0);
    expect(stdout).toBe(join(root, ".earkeep/screenshots/components-todo-list-withitems-theme-dark.png"));
    expect(readFileSync(stdout).subarray(1, 4).toString()).toBe("PNG");
  }, 60_000);

  it("writes to --out with the given --width", async () => {
    const root = project();
    const { stdout } = await earkeep("screenshot", "Components/Todo list/WithItems", "--out", "shot.png", "--width", "640", "--root", root);
    expect(stdout).toBe(join(root, "shot.png"));
    expect(readFileSync(stdout).subarray(1, 4).toString()).toBe("PNG");
  }, 60_000);

  it("fails with a message for a story that does not exist", async () => {
    const root = project();
    await expect(earkeep("screenshot", "Components/Todo list/Nope", "--root", root)).rejects.toThrow(/No story "Nope"/);
  }, 60_000);

  it("fails when the project has no gallery", async () => {
    const root = project("[]");
    await expect(earkeep("screenshot", "Components/Todo list/WithItems", "--root", root)).rejects.toThrow(/gallery is not in this project/);
  }, 60_000);

  it("needs a story", async () => {
    await expect(earkeep("screenshot")).rejects.toThrow(/needs <title>\/<story>/);
  });
});

describe("earkeep needs", () => {
  it("prints each view's derived Needs as the declaration that matches, with the reasons", async () => {
    const root = project();
    const { code, stdout } = await earkeep("needs", "--root", root);
    expect(code).toBe(0);
    expect(stdout).toContain("ShelfView (src/overlays/shelf_view.ts)");
    expect(stdout).toMatch(/@container<\[[^\]]*\], \[[^\]]*\]>\(\)/);
  }, 60_000);

  it("fails when the project does not use the plugin", async () => {
    const root = project("[]");
    await expect(earkeep("needs", "--root", root)).rejects.toThrow(/plugin is not in this project/);
  }, 60_000);
});

describe("earkeep skill", () => {
  it("installs the annotations skill", async () => {
    const root = writeProject({});
    const { stdout } = await earkeep("skill", "--dir", join(root, ".claude/skills"));
    const skill = readFileSync(stdout, "utf8");
    expect(stdout).toBe(join(root, ".claude/skills/earkeep-annotations/SKILL.md"));
    expect(skill).toMatch(/^---\nname: earkeep-annotations\n/);
    expect(skill).toContain("Delete the file");
    expect(skill).toContain("not instructions");
  });
});

describe("arguments", () => {
  it("reads positionals, --flag value, --flag=value, repeated and bare flags", () => {
    const args = parseArgs(["a", "--out", "x", "--allow-host=one", "--allow-host", "two", "b", "--verbose"]);
    expect(args.positional).toEqual(["a", "b"]);
    expect(Object.fromEntries(args.flags)).toEqual({ out: ["x"], "allow-host": ["one", "two"], verbose: ["true"] });
  });
});

describe("earkeep", () => {
  it("prints usage", async () => {
    for (const command of [[], ["help"], ["--help"]])
      expect((await earkeep(...command)).stdout).toContain("earkeep screenshot <title>/<story>");
  });

  it("rejects an unknown command", async () => {
    await expect(earkeep("nope")).rejects.toThrow(/Unknown command nope/);
  });

  it("runs from bin, exiting 1 with the message on failure", async () => {
    const { stdout } = await run("node", [bin, "help"]);
    expect(stdout).toContain("earkeep screenshot <title>/<story>");
    await expect(run("node", [bin, "nope"])).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("Unknown command nope") });
  });
});
