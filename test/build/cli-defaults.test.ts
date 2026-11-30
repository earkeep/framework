/** The CLI's defaults and outcomes, with what it drives mocked: what each command hands on when a flag is left out. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const calls = vi.hoisted(() => ({
  renderer: [] as unknown[],
  listen: [] as unknown[][],
  prerender: [] as Record<string, unknown>[],
  screenshot: [] as Record<string, unknown>[],
  skill: [] as string[],
  failed: [] as string[],
}));

vi.mock("../../src/server/renderer.ts", () => ({
  createRenderer: async (options: unknown) => {
    calls.renderer.push(options);
    return { close: async () => {} };
  },
}));
vi.mock("../../src/server/proxy.ts", () => ({
  createRenderProxy: () => ({
    listen: (...args: unknown[]) => (calls.listen.push(args.slice(0, 2)), (args[2] as () => void)()),
    close: () => {},
  }),
}));
vi.mock("../../src/server/prerender.ts", () => ({
  prerender: async (options: Record<string, unknown>) => (calls.prerender.push(options), { failed: calls.failed }),
}));
vi.mock("../../src/server/screenshot.ts", () => ({
  screenshot: async (options: Record<string, unknown>) => (calls.screenshot.push(options), "shot.png"),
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
  process.removeAllListeners("SIGINT");
  process.removeAllListeners("SIGTERM");
});

/** Start `earkeep render`, which serves until a signal: what it listened on. */
async function serve(...argv: string[]) {
  void main(["render", "--upstream", "http://app.test", ...argv]);
  await vi.waitFor(() => expect(calls.listen).toHaveLength(1));
  return calls.listen[0];
}

describe("earkeep render", () => {
  it("listens on every address at :8080, rendering with Lightpanda, when told neither", async () => {
    expect(await serve()).toEqual([8080, "0.0.0.0"]);
    expect(calls.renderer[0]).toMatchObject({ browser: "lightpanda", allowHosts: [], timeout: undefined });
  });

  it("takes a bare port as one on every address, and a host with its port", async () => {
    expect(await serve("--listen", "9000")).toEqual([9000, "0.0.0.0"]);
    calls.listen.length = 0;
    expect(await serve("--listen", "127.0.0.1:9001", "--browser", "chrome", "--timeout", "500")).toEqual([9001, "127.0.0.1"]);
    expect(calls.renderer.at(-1)).toMatchObject({ browser: "chrome", timeout: 500 });
  });
});

describe("earkeep prerender", () => {
  it("writes into dist unless told otherwise, and exits 1 when a route failed", async () => {
    expect(await main(["prerender", "/"])).toBe(0);
    expect(calls.prerender[0]).toMatchObject({ routes: ["/"], out: "dist" });
    calls.failed.push("/broken");
    expect(await main(["prerender", "/", "/broken", "--out", "site"])).toBe(1);
    expect(calls.prerender[1]).toMatchObject({ out: "site" });
  });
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

  it("installs the skill into .claude/skills unless told otherwise", async () => {
    expect(await main(["skill"])).toBe(0);
    expect(calls.skill).toEqual([".claude/skills"]);
  });
});
