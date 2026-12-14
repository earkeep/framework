/** Functions only as event handlers (BLD-13), handlers passed by path (BLD-14), and a ViewModel that takes no event (BLD-15). */
import { describe, it, expect, afterAll } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import type { Checks } from "../../src/vite/types.ts";
import earkeep from "../../src/vite/index.ts";
import { cleanup, viteConfig, writeProject } from "./helpers.ts";

afterAll(cleanup);

const tsconfig = (extra = {}) =>
  JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "bundler",
      strict: true,
      allowImportingTsExtensions: true,
      jsx: "react-jsx",
      jsxImportSource: "@earkeep/framework",
      paths: { "@earkeep/framework": [`${new URL("../../src/index.ts", import.meta.url).pathname}`] },
      ...extra,
    },
  });

interface Setup {
  /** The template or JSX the view returns. */
  body: string;
  /** Members of the ViewModel interface the view uses (each is called by the body). */
  vm?: string;
  /** Code between the interface and the view. */
  preamble?: string;
  /** The view's members besides render. */
  members?: string;
  /** Props of the `Card` element. */
  cardProps?: string;
  jsx?: boolean;
}

function project({ body, vm = "", preamble = "", members = "", cardProps = "{ label?: string }", jsx = false }: Setup) {
  const ext = jsx ? "tsx" : "ts";
  return writeProject({
    "index.html": `<!doctype html><html><body><x-main-panel></x-main-panel></body></html>`,
    "tsconfig.json": tsconfig(),
    [`src/card.${ext}`]: `
import { UIElement, html } from "@earkeep/framework";
export type CardProps = ${cardProps};
export class Card extends UIElement<CardProps, { toggle: string }> {
  render() { return ${jsx ? "<b></b>" : "html`<b></b>`"}; }
}`,
    [`src/main.${ext}`]: `
import { container, ViewElement, html } from "@earkeep/framework";
import { Card } from "./card.${ext}";
void [Card];
export interface MainPanelViewModel { ${vm} }
declare function plain(value: string): void;
${preamble}
@container<[], [MainPanelViewModel]>()
export class MainPanel extends ViewElement<MainPanelViewModel> {
  ${members}
  render(vm: MainPanelViewModel) { return ${body}; }
}`,
  });
}

async function built(root: string, checks?: Partial<Checks>) {
  const warnings: string[] = [];
  await build({
    ...viteConfig(root, { external: ["MainPanelViewModel"], include: "src/**/*.{ts,tsx}", checks }),
    mode: "production",
    build: { write: false, minify: false, rollupOptions: { onwarn: (w) => warnings.push(w.message) } },
  });
  return warnings;
}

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

describe("a handler passed by path that cannot take an event (BLD-15)", () => {
  it("is a build error when the method declares a parameter an event cannot be passed as", async () => {
    for (const member of ["open(id?: string): void;", "open(id: string): void;", "open(n: number | undefined): void;"]) {
      const root = project({ body: "html`<b @click=${vm.open}></b>`", vm: member });
      await expect(built(root)).rejects.toThrow(
        /vm\.open is bound to @click but declares a parameter an event cannot be passed as[\s\S]*\(BLD-15\)/,
      );
    }
  });

  it("is a build error for a method of the view, and in JSX", async () => {
    const view = project({ body: "html`<b @click=${this.open}></b>`", members: "open(id: string) { plain(id); }" });
    await expect(built(view)).rejects.toThrow(/this\.open is bound to @click/);
    const jsx = project({ jsx: true, body: "<b on:click={vm.open} />", vm: "open(id?: string): void;" });
    await expect(built(jsx)).rejects.toThrow(/vm\.open is bound to @click/);
  });

  it("asks a method of the ViewModel for no parameter at all, whatever its type", async () => {
    for (const member of [
      "save(opts: { force: boolean }): void;",
      "set(v: unknown): void;",
      "log(...m: string[]): void;",
      "pick<T>(x: T): void;",
      "open(p: Partial<{ a: 1 }>): void;",
      "open(p: object): void;",
      "open(p?: any): void;",
      "open(): void; open(id: string): void;",
    ]) {
      const name = member.split(/[(<]/)[0];
      const root = project({ body: `html\`<b @click=\${vm.${name}}></b>\``, vm: member });
      await expect(built(root)).rejects.toThrow(/BLD-15/);
    }
  });

  it("checks the shape against the event that is bound, a named interface as well as one written in place", async () => {
    const root = project({
      body: "html`<b @keydown=${this.named} @click=${this.mouse} @pick=${this.custom}></b>`",
      preamble: "interface KeyLike { key: string }",
      members: "named(e: KeyLike) { plain(e.key); } mouse(e: { clientX: number }) { void e; } custom(e: { detail: string }) { void e; }",
    });
    expect(await built(root)).toEqual([]);
    const wrong = project({
      body: "html`<b @click=${this.named}></b>`",
      preamble: "interface KeyLike { key: string }",
      members: "named(e: KeyLike) { plain(e.key); }",
    });
    await expect(built(wrong)).rejects.toThrow(/BLD-15/);
  });

  it("checks a declared custom event against its own type, even under a native name", async () => {
    const root = project({
      body: "html`<x-card @toggle=${this.shape} @pick=${this.named}></x-card>`",
      preamble: "interface Picked { detail: string }",
      members: "shape(e: { detail: string }) { void e; } named(e: Picked) { void e; }",
    });
    writeFileSync(
      join(root, "src/card.ts"),
      (await import("node:fs"))
        .readFileSync(join(root, "src/card.ts"), "utf8")
        .replace("{ toggle: string }", "{ toggle: string; pick: string }"),
    );
    expect(await built(root)).toEqual([]);
  });

  it("finds a ViewModel receiver through a nullable or a union type", async () => {
    const root = project({
      body: "html`<b @click=${vm.cur?.open}></b>`",
      preamble: "export interface RowViewModel { open(x?: unknown): void } export interface SideViewModel { open(x?: unknown): void }",
      vm: "readonly cur: RowViewModel | SideViewModel | null;",
    });
    await expect(built(root)).rejects.toThrow(/BLD-15/);
  });

  it("refuses a second parameter the event cannot fill, and an overload that takes none of the event", async () => {
    const second = project({ body: "html`<b @click=${this.two}></b>`", members: "two(e: Event, id: string) { void [e, id]; }" });
    await expect(built(second)).rejects.toThrow(/BLD-15/);
    const overload = project({
      body: "html`<b @click=${this.many}></b>`",
      members: "many(e: Event): void; many(id: string): void; many(x: unknown) { void x; }",
    });
    await expect(built(overload)).rejects.toThrow(/BLD-15/);
  });

  it("names a ViewModel member whose parameter is a type that extends Event", async () => {
    const root = project({ body: "html`<b>${vm.sel(1 as never)}</b>`", vm: "sel<T extends Event>(e: T): string;" });
    await expect(built(root)).rejects.toThrow(/MainPanelViewModel\.sel takes an event/);
  });

  it("passes a method with no parameter, or whose first parameter an event can be passed as", async () => {
    const root = project({
      body: `html\`<b @click=\${vm.none} @keydown=\${this.key} @input=\${this.any} @focus=\${this.unknown} @blur=\${this.rest} @pick=\${this.custom} @change=\${this.wide} @submit=\${this.both} @keyup=\${this.shape} @keydown.stop=\${this.pick}></b>\``,
      vm: "none(): void;",
      members: `
        key(e: KeyboardEvent) { plain(e.key); }
        any(e: any) { plain(e); }
        unknown(e: unknown) { void e; }
        rest(...all: string[]) { plain(all[0]); }
        custom(e: CustomEvent<string>) { plain(e.detail); }
        wide(e?: Event) { void e; }
        shape(e: { key: string }) { plain(e.key); }
        pick(e: Pick<KeyboardEvent, "key">) { plain(e.key); }
        both(e: Event & { currentTarget: HTMLElement }, more?: number) { void [e, more]; }`,
    });
    expect(await built(root)).toEqual([]);
  });

  it("passes anything that is not a path, a typed function or a listener of the document", async () => {
    const root = project({
      body: "html`<b @click=${(id?: string) => plain(id ?? '')} @pick=${listener} @focus=${vm.maybe} @document:keydown=${vm.open} @window:resize=${vm.open}></b>`",
      vm: "open(id?: string): void; readonly maybe: undefined;",
      preamble: "const listener = { handleEvent(e: Event) { void e; } };",
    });
    expect(await built(root)).toEqual([]);
  });

  it("is reported as a warning, and the build goes on, when the check is set to warn", async () => {
    const root = project({ body: "html`<b @click=${vm.open}></b>`", vm: "open(id?: string): void;" });
    const warnings = await built(root, { eventFreeHandlers: "warn" });
    expect(warnings.join("\n")).toMatch(/1 finding in [\s\S]*vm\.open is bound to @click[\s\S]*src\/main\.ts:\d+:\d+/);
  });

  it("is a build error when a ViewModel member takes an event, whatever the event type", async () => {
    for (const member of [
      "key(e: KeyboardEvent): void;",
      "pick(e: CustomEvent<string>): void;",
      "any(e: Event | undefined): void;",
      "both(e: Event & { x: 1 }): void;",
      "readonly fn: (e: MouseEvent) => void;",
      "overload: { (e: InputEvent): void; (n: number): void };",
    ]) {
      const name = member.replace(/^readonly /, "").split(/[(:]/)[0];
      const root = project({ body: `html\`<b @click=\${vm.${name}}></b>\`` + "", vm: member });
      await expect(built(root)).rejects.toThrow(
        new RegExp(`MainPanelViewModel\\.${name} takes an event as its parameter \\w+ \\(src/main\\.ts:\\d+\\)[\\s\\S]*\\(BLD-15\\)`),
      );
    }
  });

  it("passes a ViewModel member that takes domain values, a value shaped like an event, or a class of a similar name", async () => {
    const root = project({
      body: "html`<b @click=${vm.save}>${vm.title}</b>${plain(vm.name)}${vm.fn(1)}${vm.open('a', { detail: 'x' })}${vm.when(new Date())}${vm.mine(1 as unknown as MyEvent)}`",
      vm: "save(): void; readonly title: string; readonly name: string; fn(n: number): void; open(id: string, e: { detail: string }): void; when(d: Date): void; mine(e: MyEvent): void;",
      preamble: "class MyEvent { type = 'x'; }",
    });
    expect(await built(root)).toEqual([]);
  });

  it("does not crash when the project's lib has no DOM: no parameter is then an event", async () => {
    const root = project({ body: "html`<b @click=${vm.open}></b>`", vm: "open(id?: string): void;" });
    writeFileSync(join(root, "tsconfig.json"), tsconfig({ lib: ["ES2022"] }));
    await expect(built(root)).rejects.toThrow(/BLD-15/);
  });

  it("is reported as a warning, and the build goes on, when set to warn; and not at all when off", async () => {
    const root = project({ body: "html`<b @click=${vm.pick}></b>`", vm: "pick(e: Event): void;" });
    const warnings = await built(root, { eventFreeHandlers: "warn" });
    expect(warnings.join("\n")).toMatch(/MainPanelViewModel\.pick takes an event/);
    expect(await built(root, { eventFreeHandlers: "off" })).toEqual([]);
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
