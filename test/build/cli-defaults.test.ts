/** The CLI's defaults and outcomes, with what it drives mocked: what each command hands on when a flag is left out. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const calls = vi.hoisted(() => ({
  screenshot: [] as Record<string, unknown>[],
  skill: [] as string[],
  needs: [] as string[],
}));

vi.mock("../../src/server/screenshot.ts", () => ({
  screenshot: async (options: Record<string, unknown>) => (calls.screenshot.push(options), "shot.png"),
}));
vi.mock("../../src/server/needs.ts", () => ({
  needs: async (root: string) => (calls.needs.push(root), "needs"),
}));
vi.mock("../../src/server/skill.ts", () => ({
  installSkill: (dir: string) => (calls.skill.push(dir), `${dir}/earkeep`),
}));

const { main } = await import("../../src/cli.ts");

beforeEach(() => {
  for (const list of Object.values(calls)) list.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("earkeep screenshot and skill", () => {
  it("shoots in the current folder at the story's own width unless told otherwise", async () => {
    expect(await main(["screenshot", "UI/Chip/Default", "--theme", "dark"])).toBe(0);
    expect(calls.screenshot[0]).toMatchObject({
      story: "UI/Chip/Default",
      picks: { theme: "dark" },
      root: process.cwd(),
      width: undefined,
    });
  });

  it("reports the needs of the project in the current folder unless told otherwise", async () => {
    expect(await main(["needs"])).toBe(0);
    expect(calls.needs).toEqual([process.cwd()]);
  });

  it("installs the skill into .claude/skills unless told otherwise", async () => {
    expect(await main(["skill"])).toBe(0);
    expect(calls.skill).toEqual([".claude/skills"]);
  });
});
