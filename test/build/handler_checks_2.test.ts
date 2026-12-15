/** Functions only as event handlers (BLD-13), handlers passed by path (BLD-14), and a ViewModel that takes no event (BLD-15). */
import { describe, it, expect, afterAll } from "vitest";
import { project, built } from "./handler_checks_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("a function given as a prop (BLD-13)", () => {
  it("is a build error on an element of the project, in a template", async () => {
    const root = project({
      body: "html`<x-card .label=${plain}></x-card>`",
      preamble: "const fn = () => 1;",
      members: "",
    });
    await expect(built(root)).rejects.toThrow(/<x-card \.label=…> is given a function[\s\S]*\(BLD-13\)[\s\S]*src\/main\.ts:\d+:\d+/);
    const closure = project({ body: "html`<x-card .label=${() => 1}></x-card>`" });
    await expect(built(closure)).rejects.toThrow(/BLD-13/);
  });

  it("is a build error when the type of the value is a function or a union with one", async () => {
    const root = project({ body: "html`<x-card .label=${maybe}></x-card>`", preamble: "declare const maybe: string | (() => void);" });
    await expect(built(root)).rejects.toThrow(/BLD-13/);
  });

  it("is a build error in JSX", async () => {
    const root = project({ jsx: true, body: "<x-card prop:label={() => 1} />" });
    await expect(built(root)).rejects.toThrow(/<x-card \.label=…> is given a function/);
  });

  it("passes data, null, a handler, and a function given to an element the project does not define", async () => {
    const root = project({
      body: 'html`<x-card .label=${"a"} .other=${null} @toggle=${vm.go}></x-card><div .onclick=${plain}></div><x-outside .cb=${plain}></x-outside>`',
      vm: "go(): void;",
    });
    await expect(built(root)).resolves.toEqual([]);
  });

  it("is a build error when an element declares a prop that is a function", async () => {
    const root = project({ body: "html`<i></i>`", cardProps: "{ onToggle: (id: string) => void }" });
    await expect(built(root)).rejects.toThrow(
      /Card \(src\/card\.ts\) declares its prop onToggle as a function \(src\/card\.ts:\d+\)[\s\S]*BLD-13/,
    );
    const optional = project({ body: "html`<i></i>`", cardProps: "{ done?: () => void }" });
    await expect(built(optional)).rejects.toThrow(/prop done as a function/);
  });

  it("is reported as a warning, and the build goes on, when the check is set to warn", async () => {
    const root = project({
      body: "html`<x-card .label=${plain}></x-card>`",
      cardProps: "{ label?: string; onToggle?: () => void }",
    });
    const warnings = await built(root, { functionProps: "warn" });
    expect(warnings.join("\n")).toMatch(/Card \(src\/card\.ts\) declares its prop onToggle as a function/);
    expect(warnings.join("\n")).toMatch(/1 finding in .*main\.ts:[\s\S]*<x-card \.label=…> is given a function/);
  });

  it("reports a function member of a mapped Props type, which has no declaration to point at", async () => {
    const root = project({ body: "html`<i></i>`", cardProps: 'Record<"onToggle", () => void>' });
    await expect(built(root)).rejects.toThrow(/prop onToggle as a function \(src\/card\.ts:4\)/);
  });

  it("is not reported at all when the check is off", async () => {
    const root = project({ body: "html`<x-card .label=${plain}></x-card>`", cardProps: "{ onToggle?: () => void }" });
    expect(await built(root, { functionProps: "off" })).toEqual([]);
  });
});
