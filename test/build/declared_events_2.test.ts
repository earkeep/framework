/** Events an element declares, bound in an `html` template: the build checks the name and the handler's event. */
import { describe, it, expect, afterAll } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import earkeep from "../../src/vite/index.ts";
import { viteConfig } from "./helpers.ts";
import { tsconfig, project, built } from "./declared_events_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("events bound on an element that declares events", () => {
  it("still takes the events of the DOM, and a listener on the document or window", async () => {
    const root = project(
      `html\`<x-picker @click=\${(e: MouseEvent) => e.button} @document:keydown=\${(e: KeyboardEvent) => e.key}></x-picker>\``,
    );
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("checks an event with modifiers against the declaration as it checks the bare one (BLD-6)", async () => {
    const ok = project(
      `html\`<x-picker @pick.stop=\${(e: CustomEvent<string>) => e.detail} @back.prevent.self=\${vm.back} @click.stop=\${(e: MouseEvent) => e.button}></x-picker>\``,
    );
    await expect(built(ok)).resolves.toBeUndefined();
    const wrongName = project(`html\`<x-picker @pik.stop=\${() => 1}></x-picker>\``);
    await expect(built(wrongName)).rejects.toThrow(/<x-picker> emits no "pik"/);
    const wrongHandler = project(`html\`<x-picker @pick.stop.prevent=\${(e: CustomEvent<number>) => e.detail}></x-picker>\``);
    await expect(built(wrongHandler)).rejects.toThrow(/The handler of @pick on <x-picker> does not take the CustomEvent declared for it/);
  });

  it("refuses an unknown, repeated or empty modifier, passive with prevent, and a modifier on a binding that is no listener (BLD-7)", async () => {
    const cases: [string, RegExp][] = [
      ["@click.enter=${vm.back}", /"\.enter" is no listener modifier[\s\S]*src\/main\.ts:\d+:\d+/],
      ["@click.stop.stop=${vm.back}", /"\.stop" is written twice/],
      ["@click.=${vm.back}", /an empty one is no listener modifier/],
      ["@click.Stop=${vm.back}", /is no listener modifier/],
      ["@wheel.passive.prevent=${vm.back}", /"\.passive" and "\.prevent" do not go together/],
      ["@document:keydown.esc=${vm.back}", /"\.esc" is no listener modifier/],
      ["class.prevent=${vm.back}", /belong on a listener/],
    ];
    for (const [attr, message] of cases) {
      const root = project(`html\`<x-plain ${attr}></x-plain>\``);
      await expect(built(root)).rejects.toThrow(message);
    }
  });

  it("leaves an element that declares no events as it was", async () => {
    const root = project(`html\`<x-plain @anything=\${(e: MouseEvent) => e.button} @pick=\${vm.pick}></x-plain>\``);
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("does not crash when the project's lib has no DOM: the events of the DOM are then unknown", async () => {
    const root = project(`html\`<x-picker @click=\${() => 1}></x-picker>\``);
    writeFileSync(join(root, "tsconfig.json"), tsconfig.replace('"strict":true', '"strict":true,"lib":["ES2022"]'));
    await expect(built(root)).rejects.toThrow(/emits no "click"/);
  });

  it("leaves a handler unchecked when another plugin changed the file first", async () => {
    const root = project(`html\`<x-picker @pick=\${(e: MouseEvent) => e.button}></x-picker>\``);
    const earlier = {
      name: "earlier",
      enforce: "pre" as const,
      transform: (c: string, id: string) => (id.endsWith("main.ts") ? c + "\n// earlier" : null),
    };
    const config = viteConfig(
      root,
      { external: ["MainPanelViewModel"] },
      { plugins: [earlier, earkeep({ external: ["MainPanelViewModel"] })] },
    );
    await expect(build({ ...config, mode: "production", build: { write: false, minify: false } })).resolves.toBeDefined();
  });
});
