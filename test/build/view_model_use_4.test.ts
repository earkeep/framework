/** The minimal ViewModel interface (VW-13): what the analysis says each view does with its ViewModel. */
import { describe, it, expect, afterAll } from "vitest";
import { run, typed } from "./view_model_use_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("a view that reaches the ViewModel through this.vm", () => {
  it("follows the uses in its methods, and in the methods of a view it extends", () => {
    const { use, errors } = run({
      extra: typed,
      head: `export class Base<V extends object> extends ViewElement<V> {
        render(): never { throw new Error(); }
        protected baseB() { return (this.vm as MainViewModel).b; }
      }`,
      base: "Base<MainViewModel>",
      vm: `readonly a: string; readonly b: string; go(): void; draft: string`,
      body: `render(vm: MainViewModel) { return html\`\${vm.a}<b @click=\${this.go}></b>\`; }
      protected go() { this.vm.go(); this.vm.draft = "x"; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b"]);
    expect(use.called).toEqual(["go"]);
    expect(use.written).toEqual(["draft"]);
  });

  it("is not a use of a member of a vm field the view declares itself", () => {
    const { use } = run({
      extra: typed,
      vm: `readonly a: string; readonly b: string`,
      body: `vm!: MainViewModel;
      render(vm: MainViewModel) { return html\`\${vm.a}\`; }
      other() { return this.vm.b; }`,
    });
    expect(use.read).toEqual(["a"]);
  });
});

describe("a view that keeps the ViewModel", () => {
  it("follows a field the view assigns it to", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string; go(): void; draft: string`,
      body: `#vm: MainViewModel | null = null;
      render(vm: MainViewModel) {
        this.#vm = vm;
        return html\`\${vm.a}<b @click=\${() => this.#vm!.go()}></b><i @click=\${() => { if (this.#vm) this.#vm.draft = "x"; }}></i>\`;
      }
      protected rendered() { void this.#vm?.b; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b"]);
    expect(use.called).toEqual(["go"]);
    expect(use.written).toEqual(["draft"]);
  });

  it("follows the field once, however often it is assigned", () => {
    const { use, errors } = run({
      vm: `readonly a: string`,
      body: `#vm: MainViewModel | null = null;
      render(vm: MainViewModel) { this.#vm = vm; this.#vm = vm; return html\`\${this.#vm.a}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a"]);
  });

  it("is not made to use a member by testing or comparing the ViewModel", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string`,
      body: `#last: MainViewModel | null = null;
      render(vm: MainViewModel) {
        const same = this.#last === vm;
        const other = this.#last !== vm;
        const present = !vm;
        const both = vm && vm.a;
        const either = vm ? vm.a : "";
        if (vm) void vm.b;
        void [same, other, present, both, either];
        return html\`\`;
      }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b"]);
    expect(use.escaped).toBeUndefined();
  });

  it("is not made to use a member by binding a method to it", () => {
    const { use, errors } = run({
      vm: `readonly a: string; save(hub: string): void`,
      body: `render(vm: MainViewModel) { return html\`\${vm.a}<b @click=\${vm.save.bind(vm, "x")}></b>\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "save"]);
    expect(use.escaped).toBeUndefined();
  });
});

describe("what cannot be followed", () => {
  it("takes the parameter type of a function whose body it cannot read", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string; readonly c: string`,
      head: `declare function show(m: { readonly a: string; readonly b: string }): string;`,
      body: `render(vm: MainViewModel) { return html\`\${show(vm)}\${vm.c}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.passed).toEqual(["a", "b"]);
    expect(use.escaped).toBeUndefined();
  });

  it("does not ask a passed property to be readonly", () => {
    const { use, errors } = run({
      vm: `a: string; readonly b: string`,
      head: `declare function show(m: { a: string }): string;`,
      body: `render(vm: MainViewModel) { return html\`\${show(vm)}\${vm.b}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.passed).toEqual(["a"]);
  });

  it("fails the build when the whole interface goes to a function it cannot read", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string`,
      head: `declare function show(m: MainViewModel): string;`,
      body: `render(vm: MainViewModel) { return html\`\${show(vm)}\`; }`,
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/gets away from MainView \(src\/main.ts\).*handed whole to show.*src\/main.ts:\d+/);
    expect(errors[0]).toMatch(/hands on only the members it means to/);
    expect(use.escaped).toMatch(/handed whole to show/);
    expect(use.unused).toEqual([]);
  });

  it("fails the build for a call it cannot resolve, a rest parameter and a call past the parameters", () => {
    for (const call of [`(loose as any)(vm)`, `rest(vm)`, `rest(1, vm)`]) {
      const { use, errors } = run({
        vm: `readonly a: string; readonly b: string`,
        head: `declare const loose: unknown; declare function rest(...args: unknown[]): string;`,
        body: `render(vm: MainViewModel) { void ${call}; return html\`\${vm.a}\`; }`,
      });
      expect(errors).toHaveLength(1);
      expect(use.escaped).toMatch(/handed whole to/);
    }
  });

  it("fails the build when vm is used as a value", () => {
    for (const use of [`{ vm }`, `[vm]`, `(() => vm)`, `(vm as unknown as () => void)()`]) {
      const { use: found, errors } = run({
        vm: `readonly a: string; readonly b: string`,
        body: `render(vm: MainViewModel) { void ${use}; return html\`\${vm.a}\`; }`,
      });
      expect(errors).toHaveLength(1);
      expect(found.escaped).toMatch(/used as a value/);
    }
  });

  it("fails the build when a member is chosen at run time, or the interface is spread", () => {
    const dynamic = run({
      vm: `readonly a: string; readonly b: string`,
      body: `render(vm: MainViewModel) { const key = "b" as keyof MainViewModel; return html\`\${vm.a}\${vm[key]}\`; }`,
    });
    expect(dynamic.errors).toHaveLength(1);
    expect(dynamic.use.escaped).toMatch(/at run time/);
    const rest = run({
      vm: `readonly a: string; readonly b: string`,
      body: `render({ a, ...others }: MainViewModel) { return html\`\${a}\${others.b}\`; }`,
    });
    expect(rest.errors).toHaveLength(1);
    expect(rest.use.escaped).toMatch(/spread/);
  });
});
