/** `bind`: lowered at build time to the property read, the listener and the write; BLD-8 to BLD-12. */
import { describe, it, expect, afterAll } from "vitest";
import { project, built, template, values, failing } from "./bind_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("a checkbox", () => {
  it("binds a boolean to .checked on change", async () => {
    const code = await built(project({ body: 'html`<input type="checkbox" bind=${vm.on}>`', vm: "on: boolean;" }));
    expect(template(code)).toMatch(/\.checked[\s\S]*@change/);
    expect(values(code)).toContain("vm.on = __e.currentTarget.checked");
  });

  it("binds membership of its value in a string[]", async () => {
    const code = await built(project({ body: 'html`<input type="checkbox" value="mon" bind=${vm.days}>`', vm: "days: string[];" }));
    expect(values(code)).toContain('() => vm.days.includes("mon")');
    expect(values(code)).toContain("vm.days = __t.checked ?");
  });

  it("binds membership of its value in a Set<string>, the value being bound", async () => {
    const code = await built(
      project({
        body: 'html`<input type="checkbox" value=${vm.key} bind=${vm.keys}>`',
        vm: "readonly key: string; keys: Set<string>;",
      }),
    );
    expect(values(code)).toContain("() => vm.keys.has(vm.key)");
    expect(values(code)).toContain("vm.keys = __s");
  });

  it("is the same in JSX", async () => {
    const code = await built(
      project({ jsx: true, body: '<input type="checkbox" value="mon" bind={vm.days} />', vm: "days: readonly string[];" }),
    );
    expect(values(code)).toContain('vm.days.includes("mon")');
  });
});

describe("a radio", () => {
  it("is checked when the path is its value, and writes its value when it becomes checked", async () => {
    const code = await built(project({ body: 'html`<input type="radio" value="daily" bind=${vm.kind}>`', vm: "kind: string;" }));
    expect(values(code)).toContain('() => vm.kind === "daily"');
    expect(values(code)).toContain("if (__t.checked) vm.kind = __t.value;");
  });

  it("takes a union of literals that has its value, and a bound value", async () => {
    await built(project({ body: 'html`<input type="radio" value="daily" bind=${vm.kind}>`', vm: 'kind: "daily" | "weekly";' }));
    const code = await built(
      project({ body: 'html`<input type="radio" value=${vm.k} bind=${vm.kind}>`', vm: 'readonly k: string; kind: "daily" | "weekly";' }),
    );
    expect(values(code)).toContain("vm.kind === vm.k");
  });
});

describe("details", () => {
  it("binds .open to a boolean, on toggle", async () => {
    const code = await built(project({ body: "html`<details bind=${vm.open}></details>`", vm: "open: boolean;" }));
    expect(template(code)).toMatch(/\.open[\s\S]*@toggle/);
    expect(values(code)).toContain("vm.open = __e.currentTarget.open");
  });
});

describe("the type of the path (BLD-10)", () => {
  it.each<[string, string, RegExp]>([
    ['<input type="text" bind=${vm.p}>', "number", /needs a path of type string: vm\.p is number/],
    ['<input type="number" bind=${vm.p}>', "string", /needs a path of type number/],
    ['<input type="date" bind=${vm.p}>', "number", /a Date where the type has one/],
    ['<input type="datetime-local" bind=${vm.p}>', "Date", /needs a path of type string/],
    ['<input type="checkbox" bind=${vm.p}>', "number", /boolean, string\[\] or Set<string>/],
    ['<input type="radio" value="x" bind=${vm.p}>', "number", /needs a path of type string/],
    ['<input type="radio" value="x" bind=${vm.p}>', '"a" | "b"', /one that admits the value of the radio/],
    ['<input type="checkbox" bind=${vm.p}>', "number[]", /boolean, string\[\] or Set<string>/],
    ['<input type="checkbox" value="x" bind=${vm.p}>', "string[] | null", /boolean, string\[\] or Set<string>/],
    ["<select bind=${vm.p}></select>", "number", /needs a path of type string/],
    ["<select multiple bind=${vm.p}></select>", "string", /string\[\]/],
    ["<details bind=${vm.p}></details>", "string", /boolean/],
    ["<x-field bind=${vm.p}></x-field>", "number", /value prop \(string\) does not take/],
  ])("is refused when it does not fit the element: %s with p: %s", async (markup, type, reason) => {
    await failing({ body: "html`" + markup + "`", vm: `p: ${type};` }, reason, /BLD-10/);
  });

  it("is refused when the input detail does not fit the path", async () => {
    const field = { props: "{ value: string | number }", events: "{ input: string | number }" };
    await failing(
      { body: "html`<x-field bind=${vm.p}></x-field>`", vm: "p: string;", field },
      /input event carries string \| number[\s\S]*BLD-10/,
    );
  });

  it("is refused in JSX too", async () => {
    await failing({ jsx: true, body: '<input type="text" bind={vm.p} />', vm: "p: number;" }, /BLD-10/);
  });

  it("is not checked when another plugin changed the file first: the checker's tree is not the one being compiled", async () => {
    const earlier = {
      name: "earlier",
      enforce: "pre" as const,
      transform: (c: string, id: string) => (id.endsWith("main.ts") ? c + "\n// earlier" : null),
    };
    const root = project({
      body: 'html`<input type="number" bind=${vm.p}><input type="checkbox" bind=${vm.p}><input type="date" bind=${vm.p}><x-field bind=${vm.p}></x-field>`',
      vm: "p: string;",
    });
    const code = await built(root, [earlier]);
    expect(values(code)).toContain("else vm.p = null");
  });
});

describe("bind written twice, or before a spread (BLD-12)", () => {
  it("is refused twice on one element", async () => {
    await failing({ body: "html`<input bind=${vm.p} bind=${vm.p}>`", vm: "p: string;" }, /binds twice[\s\S]*BLD-12/);
  });

  it("is refused before a spread, which could set the property over it", async () => {
    await failing(
      { body: "html`<input bind=${vm.p} ${vm.rest}>`", vm: "p: string; readonly rest: Record<string, unknown>;" },
      /before a spread[\s\S]*BLD-12/,
    );
  });

  it("is allowed after a spread, which then yields to the property bind sets", async () => {
    const code = await built(
      project({
        body: "html`<input ${vm.rest} bind=${vm.p} class=${vm.cls}>`",
        vm: "p: string; readonly cls: string; readonly rest: Record<string, unknown>;",
      }),
    );
    expect(template(code)).toContain('"...value class"');
  });
});
