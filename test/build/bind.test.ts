/** `bind`: lowered at build time to the property read, the listener and the write; BLD-8 to BLD-12. */
import { describe, it, expect, afterAll } from "vitest";
import { project, built, template, values, failing } from "./bind_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("a number", () => {
  it("reads and writes valueAsNumber, null when empty and the path allows it", async () => {
    const code = await built(project({ body: 'html`<input type="number" bind=${vm.every}>`', vm: "every: number | null;" }));
    expect(template(code)).toContain('".valueAsNumber"');
    expect(values(code)).toContain("() => vm.every ?? NaN");
    expect(values(code)).toContain("if (__n === __n) vm.every = __n; else vm.every = null;");
  });

  it("does not write an empty field when the path cannot be null, and takes a range", async () => {
    const code = await built(project({ body: 'html`<input type="range" bind=${vm.level}>`', vm: "level: number;" }));
    expect(values(code)).toContain("if (__n === __n) vm.level = __n;");
    expect(values(code)).not.toContain("= null");
  });
});

describe("a custom element", () => {
  it("binds its value prop and its input event, whose detail is the value", async () => {
    const code = await built(project({ body: "html`<x-field bind=${vm.draft} type=url></x-field>`", vm: "draft: string;" }));
    expect(template(code)).toMatch(/\.value[\s\S]*@input/);
    expect(values(code)).toContain("if (__e instanceof CustomEvent && __e.composedPath()[0] === __e.currentTarget) vm.draft = __e.detail;");
  });

  it("is the same in JSX, by tag and by class", async () => {
    const tag = await built(project({ jsx: true, body: "<x-field bind={vm.draft} />", vm: "draft: string;" }));
    expect(values(tag)).toContain("vm.draft = __e.detail");
    const cls = await built(project({ jsx: true, body: "<Field bind={vm.draft} />", vm: "draft: string;" }));
    expect(values(cls)).toContain("vm.draft = __e.detail");
  });

  it("binds a boolean value the element sends as a boolean", async () => {
    const field = { props: "{ value: boolean }", events: "{ input: boolean }" };
    const code = await built(project({ body: "html`<x-field bind=${vm.on}></x-field>`", vm: "on: boolean;", field }));
    expect(values(code)).toContain("vm.on = __e.detail");
  });
});

describe("a path that can be assigned (BLD-8)", () => {
  const preamble =
    'const constant = ""; declare function key(): string; let local = ""; const keyed: Record<string, string> = {}; enum Enum { A = "a" }';

  it("is a path of properties, elements and a local variable, with or without !", async () => {
    await built(
      project({
        body: 'html`<input bind=${vm.opts.a}><input bind=${vm.item.title}><input bind=${vm.item!.title}><input bind=${(vm.draft)}><input bind=${local}><input bind=${keyed["a"]}><input bind=${vm.pair}>`',
        vm: 'readonly opts: Record<"a" | "b", string>; readonly item: { title: string }; draft: string; get pair(): string; set pair(v: string);',
        preamble,
      }),
    );
  });

  // One test per case, each with its own timeout: a build takes seconds on a two-core runner.
  it.each<[string, string, RegExp]>([
    ["vm.draft.trim()", "readonly draft: string;", /not one/],
    ['"x"', "", /not one/],
    ["vm?.draft", "readonly draft: string;", /not one/],
    ["vm.item?.title", "readonly item: { title: string };", /not one/],
    ["vm.draft as string", "readonly draft: string;", /not one/],
    ["vm.item.get().title", "readonly item: { get(): { title: string } };", /not one/],
    ["keyed[key()]", "", /not one/],
    ['key()["a"]', "", /not one/],
    ["constant", "", /is a const/],
    ["imported", "", /is an import/],
    ["vm.fixed", "readonly fixed: string;", /is readonly/],
    ["vm.run", "run(): void;", /is a method/],
    ["Enum.A", "", /is not a variable or a property/],
  ])(
    "is refused when it is a call, a literal, a const, an import, readonly, or a member that cannot be assigned: %s",
    async (expression, vm, reason) => {
      await failing({ body: "html`<input bind=${" + expression + "}>`", vm, preamble }, reason, /BLD-8/);
    },
  );

  it("is refused for a getter with no setter, and for a parameter", async () => {
    await failing({ body: "html`<input bind=${vm.ro}>`", vm: "get ro(): string;" }, /is a getter with no setter[\s\S]*BLD-8/);
    await failing(
      {
        body: "row(vm.draft)",
        vm: "readonly draft: string;",
        preamble: "function row(param: string) { return html`<input bind=${param}>`; }",
      },
      /is a parameter[\s\S]*BLD-8/,
    );
  });

  it("is refused with text around it", async () => {
    await failing({ body: 'html`<input bind="a${vm.draft}">`', vm: "readonly draft: string;" }, /no text around it[\s\S]*BLD-8/);
  });

  it("is checked in JSX too", async () => {
    await failing({ jsx: true, body: "<input bind={vm.run()} />", vm: "run(): string;" }, /BLD-8/);
  });
});

describe("bind beside what it sets (BLD-11)", () => {
  const types: Record<string, string> = { p: "string", n: "number", d: "Date | null", on: "boolean", list: "string[]" };
  /** A ViewModel with the members the markup uses. */
  const vmFor = (markup: string) =>
    [...new Set([...markup.matchAll(/vm\.(\w+)/g)].map((m) => m[1]))].map((m) => `${m}: ${types[m]};`).join(" ");

  it("is refused with an explicit value, checked or open", async () => {
    const cases = [
      '<input value="x" bind=${vm.p}>',
      "<input .value=${vm.p} bind=${vm.p}>",
      '<input type="number" valueAsNumber=${vm.n} bind=${vm.n}>',
      '<input type="date" .valueAsDate=${vm.d} bind=${vm.d}>',
      '<input type="checkbox" checked bind=${vm.on}>',
      '<input type="radio" value="a" ?checked=${vm.p} bind=${vm.p}>',
      "<details open bind=${vm.on}></details>",
      "<x-field value=a bind=${vm.p}></x-field>",
      "<select multiple .selectedValues=${vm.list} bind=${vm.list}></select>",
    ];
    for (const markup of cases) await failing({ body: "html`" + markup + "`", vm: vmFor(markup) }, /cannot be written beside[\s\S]*BLD-11/);
  });

  it("is refused in JSX", async () => {
    await failing({ jsx: true, body: "<input prop:value={vm.p} bind={vm.p} />", vm: "p: string;" }, /BLD-11/);
  });

  it("allows the value of a radio or a checkbox, which is not what it sets", async () => {
    await built(project({ body: 'html`<input type="radio" value="a" bind=${vm.p}>`', vm: "p: string;" }));
  });
});
