/** Functions only as event handlers (BLD-13), handlers passed by path (BLD-14), and a ViewModel that takes no event (BLD-15). */
import { describe, it, expect, afterAll } from "vitest";
import { project, built } from "./handler_checks_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("a closure as an event handler (BLD-14)", () => {
  const closures = "html`<b @click=${() => vm.go()}></b><i @click=${function () { vm.go(); }}></i><u @click=${(() => vm.go())}></u>`";

  it("is not checked unless the check is turned on", async () => {
    expect(await built(project({ body: closures, vm: "go(): void;" }))).toEqual([]);
  });

  it("is a warning for each site, with the location, when the check is set to warn", async () => {
    const warnings = await built(project({ body: closures, vm: "go(): void;" }), { closureHandlers: "warn" });
    const text = warnings.join("\n");
    expect(text).toMatch(/3 findings in .*main\.ts/);
    expect(text.match(/\(BLD-14\)/g)).toHaveLength(3);
    expect(text).toMatch(/@click=… is given a function written in the template[\s\S]*src\/main\.ts:\d+:\d+/);
  });

  it("is a build error when the check is set to error, in JSX too", async () => {
    await expect(built(project({ body: closures, vm: "go(): void;" }), { closureHandlers: "error" })).rejects.toThrow(/BLD-14/);
    await expect(
      built(project({ jsx: true, body: "<b on:click={() => vm.go()} />", vm: "go(): void;" }), { closureHandlers: "error" }),
    ).rejects.toThrow(/BLD-14/);
  });

  it("finds a closure inside a conditional or a logical expression", async () => {
    for (const handler of [
      "vm.on ? () => vm.go() : vm.go",
      "vm.on ? vm.go : (() => vm.go())",
      "vm.on && (() => vm.go())",
      "vm.fn || (() => vm.go())",
      "vm.fn ?? (() => vm.go())",
    ]) {
      const root = project({
        body: `html\`<b @click=\${${handler}}></b>\``,
        vm: `go(): void; ${handler.includes("vm.on") ? "readonly on: boolean;" : ""} ${handler.includes("vm.fn") ? "readonly fn: (() => void) | null;" : ""}`,
      });
      await expect(built(root, { closureHandlers: "error" })).rejects.toThrow(/BLD-14/);
    }
    const plainChoice = project({
      body: "html`<b @click=${vm.on ? vm.go : vm.stop}></b><i @click=${(vm.on, vm.go)}></i>`",
      vm: "go(): void; stop(): void; readonly on: boolean;",
    });
    expect(await built(plainChoice, { closureHandlers: "error" })).toEqual([]);
  });

  it("does not touch a method passed by path, a null, or a listener on the document", async () => {
    const root = project({
      body: "html`<b @click=${vm.go} @focus=${null} @document:keydown=${vm.go}></b>`",
      vm: "go(): void;",
    });
    expect(await built(root, { closureHandlers: "error" })).toEqual([]);
  });
});
