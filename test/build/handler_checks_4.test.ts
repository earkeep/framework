/** Functions only as event handlers (BLD-13), handlers passed by path (BLD-14), and a ViewModel that takes no event (BLD-15). */
import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import earkeep from "../../src/vite/index.ts";
import { viteConfig } from "./helpers.ts";
import { project, built } from "./handler_checks_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("when another plugin changed the file first", () => {
  it("leaves a function prop and a handler unchecked: the checker's tree is not the one being compiled", async () => {
    const root = project({
      body: "html`<x-card .label=${plain} @click=${vm.open}></x-card>`",
      vm: "open(id?: string): void;",
    });
    const earlier = {
      name: "earlier",
      enforce: "pre" as const,
      transform: (c: string, id: string) => (id.endsWith("main.ts") ? c + "\n// earlier" : null),
    };
    const options = { external: ["MainPanelViewModel"], include: "src/**/*.{ts,tsx}" };
    const config = viteConfig(root, options, { plugins: [earlier, earkeep(options)] });
    await expect(build({ ...config, mode: "production", build: { write: false, minify: false } })).resolves.toBeDefined();
  });
});

describe("the checks option", () => {
  it("names the valid values when a severity is not one", async () => {
    const root = project({ body: "html`<i></i>`" });
    await expect(built(root, { functionProps: "warning" as never })).rejects.toThrow(
      /checks\.functionProps is "warning"; it must be "error", "warn" or "off"/,
    );
    await expect(built(root, { eventFreeHandlers: "ERROR" as never })).rejects.toThrow(/checks\.eventFreeHandlers is "ERROR"/);
    await expect(built(root, { closureHandlers: undefined as never })).rejects.toThrow(/checks\.closureHandlers is undefined/);
  });

  it("names the checks when one is not a check", async () => {
    const root = project({ body: "html`<i></i>`" });
    await expect(built(root, { nothing: "off" } as never)).rejects.toThrow(
      /checks\.nothing is not a check; the checks are functionProps, eventFreeHandlers, closureHandlers/,
    );
  });
});
