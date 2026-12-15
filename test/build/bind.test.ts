/** `bind`: lowered at build time to the property read, the listener and the write; BLD-8 to BLD-12. */
import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import earkeep from "../../src/vite/index.ts";
import { cleanup, viteConfig, writeProject } from "./helpers.ts";

afterAll(cleanup);

const tsconfig = JSON.stringify({
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "bundler",
    strict: true,
    allowImportingTsExtensions: true,
    jsx: "react-jsx",
    jsxImportSource: "@earkeep/framework",
    paths: { "@earkeep/framework": [`${new URL("../../src/index.ts", import.meta.url).pathname}`] },
  },
});

interface Setup {
  /** What the view returns. */
  body: string;
  /** Members of the ViewModel interface. */
  vm?: string;
  /** Code between the interface and the view. */
  preamble?: string;
  /** Props and events of the `Field` element. */
  field?: { props: string; events: string };
  jsx?: boolean;
}

function project({
  body,
  vm = "",
  preamble = "",
  field = { props: "{ value: string; type?: string }", events: "{ input: string }" },
  jsx = false,
}: Setup) {
  const ext = jsx ? "tsx" : "ts";
  return writeProject({
    "index.html": `<!doctype html><html><body><x-main-panel></x-main-panel></body></html>`,
    "tsconfig.json": tsconfig,
    [`src/field.${ext}`]: `
import { UIElement, html } from "@earkeep/framework";
export type FieldProps = ${field.props};
export const imported = "";
export class Field extends UIElement<FieldProps, ${field.events}> {
  render() { return ${jsx ? "<b></b>" : "html`<b></b>`"}; }
}`,
    [`src/plain.${ext}`]: `
import { UIElement, html } from "@earkeep/framework";
export class Plain extends UIElement<{ value?: string }> {
  render() { return ${jsx ? "<b></b>" : "html`<b></b>`"}; }
}
export class Silent extends UIElement<{ label?: string }, { toggle: string }> {
  render() { return ${jsx ? "<b></b>" : "html`<b></b>`"}; }
}`,
    [`src/main.${ext}`]: `
import { container, ViewElement, html } from "@earkeep/framework";
import { Field, imported } from "./field.${ext}";
import { Plain, Silent } from "./plain.${ext}";
void [Field, Plain, Silent, imported];
export interface MainPanelViewModel { ${vm} }
${preamble}
@container<[], [MainPanelViewModel]>()
export class MainPanel extends ViewElement<MainPanelViewModel> {
  render(vm: MainPanelViewModel) { return ${body}; }
}`,
  });
}

interface Output {
  type: string;
  code?: string;
}

/** The code of the build. */
async function built(root: string, plugins?: unknown[]): Promise<string> {
  const options = { external: ["MainPanelViewModel"], include: "src/**/*.{ts,tsx}" };
  const result = await build({
    ...viteConfig(root, options, plugins ? { plugins: [...(plugins as never[]), earkeep(options)] } : {}),
    mode: "production",
    build: { write: false, minify: false },
  });
  const outputs = (Array.isArray(result) ? result.flatMap((r) => r.output) : "output" in result ? result.output : []) as Output[];
  return outputs
    .filter((o) => o.type === "chunk")
    .map((o) => o.code)
    .join("\n");
}

/** The compiled template of the view: its markup, its parts and the thunk flags, as one string. */
const template = (code: string) => code.slice(code.indexOf("var __ekT0 = compiled(")).split(");")[0];

/** The values the view hands the template, in order. */
const values = (code: string) => code.slice(code.indexOf("htmlCompiled(__ekT0, [")).split("]);")[0].replace(/\s+/g, " ");

const failing = async (setup: Setup, ...patterns: RegExp[]) => {
  const error = await built(project(setup)).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, "the build should have been refused").toBeInstanceOf(Error);
  for (const pattern of patterns) expect((error as Error).message).toMatch(pattern);
};

describe("a text field", () => {
  it("reads .value and writes on input, and at the end of a composition", async () => {
    const code = await built(project({ body: 'html`<input type="text" bind=${vm.draft}>`', vm: "draft: string;" }));
    expect(template(code)).toMatch(/\.value[\s\S]*@input[\s\S]*@compositionend[\s\S]*\], 1, \[\s*1,\s*0,\s*0\s*\]/);
    const v = values(code);
    expect(v).toContain('() => vm.draft ?? ""');
    expect(v).toContain("if (!__e.isComposing) vm.draft = __e.currentTarget.value;");
  });

  it("is the default type, and takes a textarea, search, url, tel, email and password too", async () => {
    const bodies = [
      "html`<input bind=${vm.draft}>`",
      "html`<textarea bind=${vm.draft}></textarea>`",
      ...["search", "url", "tel", "email", "password"].map((t) => 'html`<input type="' + t + '" bind=${vm.draft}>`'),
    ];
    for (const body of bodies) {
      expect(values(await built(project({ body, vm: "draft: string | null;" })))).toContain("isComposing");
    }
  });

  it("is the same in JSX", async () => {
    const code = await built(project({ jsx: true, body: '<input type="text" bind={vm.draft} />', vm: "draft: string;" }));
    expect(values(code)).toContain("vm.draft = __e.currentTarget.value");
    const area = await built(project({ jsx: true, body: "<textarea bind={vm.draft} />", vm: "draft: string;" }));
    expect(values(area)).toContain("isComposing");
  });

  it("runs before a listener of the element's own, which sees the model updated", async () => {
    const code = await built(project({ body: "html`<input bind=${vm.draft} @input=${vm.typed}>`", vm: "draft: string; typed(): void;" }));
    const parts = template(code);
    expect(parts.indexOf('"@input"')).toBeGreaterThan(0);
    expect(parts.indexOf('"@input"')).toBeLessThan(parts.lastIndexOf('"@input"'));
  });

  it("keeps the values after it in step", async () => {
    const code = await built(
      project({
        body: "html`<p class=${vm.cls}>${vm.title}<input bind=${vm.draft} data-x=${vm.cls}>${vm.title}</p>`",
        vm: "readonly cls: string; readonly title: string; draft: string;",
      }),
    );
    expect(values(code)).toMatch(/vm\.cls, \(\) => vm\.title, \(\) => vm\.draft \?\? "", .*, .*, \(\) => vm\.cls, \(\) => vm\.title/);
  });
});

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

describe("dates and times", () => {
  it("bind a string to .value", async () => {
    for (const type of ["date", "time", "month", "week", "datetime-local"]) {
      const code = await built(project({ body: 'html`<input type="' + type + '" bind=${vm.at}>`', vm: "at: string;" }));
      expect(template(code)).toContain('".value"');
      expect(values(code)).toContain("vm.at = __e.currentTarget.value");
    }
  });

  it("bind a Date to .valueAsDate, null when empty and the path allows it", async () => {
    const code = await built(project({ body: 'html`<input type="date" bind=${vm.day}>`', vm: "day: Date | null;" }));
    expect(template(code)).toContain('".valueAsDate"');
    expect(values(code)).toContain("if (__d) vm.day = __d; else vm.day = null;");
    const plain = await built(project({ body: 'html`<input type="month" bind=${vm.day}>`', vm: "day: Date;" }));
    expect(values(plain)).toContain("if (__d) vm.day = __d;");
    expect(values(plain)).not.toContain("= null");
  });
});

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

describe("a select", () => {
  it("binds .value on change", async () => {
    const code = await built(project({ body: "html`<select bind=${vm.mode}><option value=a>a</option></select>`", vm: "mode: string;" }));
    expect(template(code)).toMatch(/\.value[\s\S]*@change/);
    expect(values(code)).toContain("vm.mode = __e.currentTarget.value");
  });

  it("binds the chosen options of a select multiple to a string[]", async () => {
    const code = await built(project({ body: "html`<select multiple bind=${vm.tags}></select>`", vm: "tags: string[];" }));
    expect(template(code)).toContain('".selectedValues"');
    expect(values(code)).toContain("selectedOptions");
  });
});

describe("details", () => {
  it("binds .open to a boolean, on toggle", async () => {
    const code = await built(project({ body: "html`<details bind=${vm.open}></details>`", vm: "open: boolean;" }));
    expect(template(code)).toMatch(/\.open[\s\S]*@toggle/);
    expect(values(code)).toContain("vm.open = __e.currentTarget.open");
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

describe("what bind is for (BLD-9)", () => {
  it("is refused on an element with no row", async () => {
    for (const markup of [
      '<input type="file" bind=${vm.draft}>',
      '<input type="color" bind=${vm.draft}>',
      "<dialog bind=${vm.draft}></dialog>",
      "<div bind=${vm.draft}></div>",
      "<div contenteditable bind=${vm.draft}></div>",
      "<input contenteditable=${vm.draft} bind=${vm.draft}>",
    ]) {
      await failing({ body: "html`" + markup + "`", vm: "draft: string;" }, /BLD-9/);
    }
  });

  it("is refused when the type or multiple is not written as text", async () => {
    await failing(
      { body: "html`<input type=${vm.kind} bind=${vm.draft}>`", vm: "readonly kind: string; draft: string;" },
      /type must be written as text[\s\S]*BLD-9/,
    );
    await failing(
      { body: "html`<select multiple=${vm.many} bind=${vm.draft}></select>`", vm: "readonly many: boolean; draft: string[];" },
      /multiple must be written as text[\s\S]*BLD-9/,
    );
  });

  it("is refused on a custom element with no value prop, no input event, or that is not the project's", async () => {
    await failing({ body: "html`<x-silent bind=${vm.draft}></x-silent>`", vm: "draft: string;" }, /no value prop[\s\S]*BLD-9/);
    await failing({ body: "html`<x-plain bind=${vm.draft}></x-plain>`", vm: "draft: string;" }, /no input event[\s\S]*BLD-9/);
    await failing(
      { body: "html`<x-elsewhere bind=${vm.draft}></x-elsewhere>`", vm: "draft: string;" },
      /not an element of the project[\s\S]*BLD-9/,
    );
  });

  it("is refused on a radio or a checkbox of a collection that has no value", async () => {
    await failing(
      { body: 'html`<input type="radio" bind=${vm.kind}>`', vm: "kind: string;" },
      /needs the value this radio stands for[\s\S]*BLD-9/,
    );
    await failing(
      { body: 'html`<input type="checkbox" bind=${vm.days}>`', vm: "days: string[];" },
      /needs the value it stands for[\s\S]*BLD-9/,
    );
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
