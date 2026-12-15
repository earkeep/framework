/** Functions only as event handlers (BLD-13), handlers passed by path (BLD-14), and a ViewModel that takes no event (BLD-15). */
import { describe, it, expect, afterAll } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tsconfig, project, built } from "./handler_checks_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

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
