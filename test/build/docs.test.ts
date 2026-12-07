/** The docs and the agent skills stay true: the spec index is current, and every skill matches the docs it cites. */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkSkills } from "../../docs/skills_check.ts";

describe("the docs", () => {
  it("has a current spec index and no rule ID used twice", () => {
    expect(() =>
      execFileSync("node", ["docs/spec_index.ts", "--check"], { cwd: fileURLToPath(new URL("../..", import.meta.url)), stdio: "pipe" }),
    ).not.toThrow();
  });

  it("is cited correctly by the skills", () => {
    expect(checkSkills()).toEqual([]);
  });
});
