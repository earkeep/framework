/** The minimal ViewModel interface (VW-13): what the analysis says each view does with its ViewModel. */
import { describe, it, expect, afterAll } from "vitest";
import { Project } from "../../src/vite/analyze.ts";
import { writeProject } from "./helpers.ts";
import { options, run } from "./view_model_use_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("review findings", () => {
  it("reads the members of a mapped type an interface extends", () => {
    for (const [ext, readonly] of [
      [`extends Record<"a" | "b", string>`, false],
      [`extends Readonly<Record<"a" | "b", string>>`, true],
    ] as const) {
      const { use } = run({
        vm: ``,
        ext,
        body: `render(vm: MainViewModel) { vm.a = vm.b; return html\`\`; }`,
      });
      expect(use.members).toEqual({ a: { kind: "property", readonly }, b: { kind: "property", readonly } });
    }
  });

  it("fails the build when the whole interface goes to a callee whose parameter merely shares member names", () => {
    const { use, errors } = run({
      vm: `readonly values: string; readonly keys: string; readonly other: string`,
      head: `declare function show(m: Array<string>): string;`,
      body: `render(vm: MainViewModel) { return html\`\${show(vm)}\${vm.other}\`; }`,
    });
    expect(errors).toHaveLength(1);
    expect(use.escaped).toMatch(/handed whole to show/);
    expect(use.passed).toEqual([]);
  });

  it("follows a constructor parameter property into the other members of the class", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string`,
      head: `class H { constructor(private readonly vm: MainViewModel) {} f() { return this.vm.a; } g() { const { vm } = this; return (this as H).vm.b + vm.a; } }`,
      body: `render(vm: MainViewModel) { return html\`\${new H(vm).f()}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b"]);
  });

  it("follows a field through a destructuring of this and a cast this", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string; readonly c: string`,
      body: `vm!: MainViewModel;
      render(vm: MainViewModel) { this.vm = vm; return html\`\${vm.a}\${this.#b()}\${(this as MainView).vm.c}\`; }
      #b() { const { vm } = this; return vm.b; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b", "c"]);
  });

  it("counts delete as a write, typeof in a type as nothing, and a literal in as a read", () => {
    const { use, errors } = run({
      vm: `a?: string; readonly b: string; readonly c: string`,
      body: `render(vm: MainViewModel) { delete vm.a; type T = typeof vm.b; void ("c" in vm); return html\`\${vm.b}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.written).toEqual(["a"]);
    expect(use.read).toEqual(["b", "c"]);
    expect(use.escaped).toBeUndefined();
  });

  it("fails the build for a computed in, an in with vm on the left, and new vm", () => {
    for (const code of [`void (key in vm);`, `void (vm in {});`, `void new (vm as any);`, `void new (vm as any)();`]) {
      const { use, errors } = run({
        vm: `readonly a: string`,
        body: `render(vm: MainViewModel) { const key = "a"; ${code} return html\`\${vm.a}\`; }`,
      });
      expect({ code, n: errors.length }).toEqual({ code, n: 1 });
      expect(use.escaped).toBeDefined();
    }
  });

  it("resolves an overloaded helper to its implementation", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string; readonly c: string`,
      head: `function pick(m: MainViewModel, n: number): string;
function pick(m: MainViewModel, n?: string): string;
function pick(m: MainViewModel): string { return m.a + m.b; }
class K { static make(m: MainViewModel): string; static make(m: MainViewModel, x: number): string; static make(m: MainViewModel): string { return m.c; } }`,
      body: `render(vm: MainViewModel) { return html\`\${pick(vm, 1)}\${K.make(vm)}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b", "c"]);
  });

  it("fails the build when the ViewModel leaks through arguments", () => {
    const { errors, use } = run({
      vm: `readonly a: string`,
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\${this.#leak(vm)}\`; }
      #leak(m: MainViewModel) { return [].slice.call(arguments); }`,
    });
    expect(errors).toHaveLength(1);
    expect(use.escaped).toMatch(/arguments/);
  });

  it("finds the ViewModel through a generic base view", () => {
    const { use, errors, analysis } = run({
      vm: `readonly a: string; readonly b: string`,
      head: `abstract class Base<V> extends ViewElement<V> {}`,
      base: "Base<MainViewModel>",
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\`; }`,
    });
    expect(use.viewModel).toBe("MainViewModel");
    expect(use.unused).toEqual(["b"]);
    expect(errors).toEqual([expect.stringMatching(/MainViewModel\.b is never used/)]);
    expect(analysis.errors.filter((e) => /must name/.test(e))).toEqual([]);
    expect(analysis.components.find((c) => c.cls.name === "MainView")!.vmToken).toMatch(/MainViewModel$/);
  });

  it("finds the ViewModel through a default type parameter and two generic bases", () => {
    const first = run({
      vm: `readonly a: string`,
      head: `abstract class Base<V = MainViewModel> extends ViewElement<V> {}`,
      base: "Base",
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\`; }`,
    });
    expect(first.use.viewModel).toBe("MainViewModel");
    const second = run({
      vm: `readonly a: string; readonly b: string`,
      head: `abstract class Base<V> extends ViewElement<V> {} abstract class Mid<W> extends Base<W> {}`,
      base: "Mid<MainViewModel>",
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\`; }`,
    });
    expect(second.use.unused).toEqual(["b"]);
  });

  it("checks a ViewModel that is a type alias or an intersection, and skips a type parameter of an enclosing function", () => {
    for (const head of [
      `type Alias = { readonly a: string; readonly b: string }`,
      `type Alias = { readonly a: string } & { readonly b: string }`,
    ]) {
      const { use, errors } = run({
        vm: ``,
        head: `${head}; export interface MainViewModel extends Alias {}`.replace(/export interface MainViewModel extends Alias \{\}/, ""),
        base: "ViewElement<Alias>",
        body: `render(vm: Alias) { return html\`\${vm.a}\`; }`,
      });
      expect(use.viewModel).toBe("Alias");
      expect(use.unused).toEqual(["b"]);
      expect(errors).toEqual([]);
    }
    const root = writeProject({
      "index.html": `<!doctype html><html><body><x-main></x-main></body></html>`,
      "src/main.ts": `import { container, ViewElement, html } from "@earkeep/framework";
export function make<V extends object>() { @container<[], []>() class NestedPanelView extends ViewElement<V> { render(vm: V) { return html\`\`; } } return NestedPanelView; }`,
    });
    expect(() => new Project(root, options).analysis()).not.toThrow();
  });

  it("reads readonly from the mapped type, and does not take a readonly the mapping removes", () => {
    const { use } = run({
      vm: ``,
      head: `interface Base { readonly a: string; readonly b: string }
type Mutable<T> = { -readonly [K in keyof T]: T[K] };`,
      ext: "extends Mutable<Base>",
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\${vm.b}\`; }`,
    });
    expect(use.members.a.readonly).toBe(false);
    expect(use.mutableButOnlyRead).toEqual(["a", "b"]);
  });

  it("fails the build when an overload's implementation takes the ViewModel as a rest parameter, or the callee has an index signature", () => {
    const rest = run({
      vm: `readonly a: string; readonly b: string`,
      head: `function f(m: Pick<MainViewModel, "a">): string;\nfunction f(...args: unknown[]): string { return String(args[0]); }`,
      body: `render(vm: MainViewModel) { return html\`\${f(vm)}\${vm.b}\`; }`,
    });
    expect(rest.use.escaped).toMatch(/rest parameter/);
    const index = run({
      vm: `readonly a: string; readonly b: string`,
      head: `declare function lib(m: { readonly a: string; [key: string]: unknown }): string;`,
      body: `render(vm: MainViewModel) { return html\`\${lib(vm)}\${vm.b}\`; }`,
    });
    expect(index.use.escaped).toMatch(/handed whole to lib/);
  });

  it("does not take the arguments of an arrow or an object key, nor the this of a nested class", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string`,
      head: `function helper(n: number) { return (m: MainViewModel) => m.b + arguments[0] + n + ({ arguments: 1 }).arguments; }`,
      body: `vm!: MainViewModel;
      render(vm: MainViewModel) {
        this.vm = vm;
        const Inner = class { vm = 1; g() { const { vm } = this; return vm.notAMember; } };
        return html\`\${vm.a}\${helper(1)(vm)}\${Inner}\`;
      }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b"]);
  });

  it("is not made to escape by a property called arguments, and skips other destructured members of this", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string`,
      head: `class H { constructor(vm: MainViewModel, other: number);
  constructor(readonly vm: MainViewModel) {}
  f() { const { other, ...rest } = this as any; const { ["z"]: zed } = this as any; const { vm: held } = this; return [held.a, rest, other, zed, this.vm.b]; } }`,
      body: `render(vm: MainViewModel) { void ({} as any).arguments; return html\`\${new H(vm, 1).f()}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b"]);
  });

  it("skips a generic view that no class gives a ViewModel", () => {
    const { analysis } = run({
      vm: `readonly a: string`,
      head: `export class Open<V extends object> extends ViewElement<V> { render(vm: V) { return html\`\`; } }`,
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\`; }`,
    });
    expect(analysis.viewModelUse.map((u) => u.view.cls.name)).toEqual(["MainView"]);
  });

  it("asks for a named interface when the ViewModel is an inline type", () => {
    const root = writeProject({
      "index.html": `<!doctype html><html><body><x-main></x-main></body></html>`,
      "src/main.ts": `import { container, ViewElement, html } from "@earkeep/framework";
@container<[], []>()
export class MainView extends ViewElement<{ readonly a: string }> { render(vm: { readonly a: string }) { return html\`\${vm.a}\`; } }`,
    });
    const errors = new Project(root, options).analysis().errors;
    expect(errors).toEqual([expect.stringMatching(/must name its ViewModel interface/)]);
  });

  it("keeps the props of a generic UI element nobody extends, and reads a default written in terms of another parameter", () => {
    const root = writeProject({
      "index.html": `<!doctype html><html><body><x-main></x-main></body></html>`,
      "src/main.ts": `import { container, ViewElement, UIElement, html } from "@earkeep/framework";
export interface PickerProps { label: string; count: number }
export class PickerElement<P extends PickerProps = PickerProps> extends UIElement<P> { render() { return html\`\`; } }
export interface MainViewModel { readonly a: string; readonly b: string }
abstract class Base<A extends object, V extends object = A> extends ViewElement<V> {}
abstract class Plain<V extends object> extends ViewElement<V> {}
@container<[], []>()
export class MainView extends Base<MainViewModel> { render(vm: MainViewModel) { return html\`\${vm.a}\`; } }
export class ForgottenView extends Plain<MainViewModel> {}
export class BareView extends Plain {}`,
    });
    const analysis = new Project(root, options).analysis();
    expect(analysis.components.find((c) => c.cls.name === "PickerElement")!.props).toEqual({ label: "string", count: "number" });
    expect(analysis.errors.filter((e) => /must name/.test(e))).toEqual([expect.stringMatching(/BareView/)]);
    expect(analysis.viewModelUse.find((u) => u.view.cls.name === "MainView")!.unused).toEqual(["b"]);
  });

  it("is not fooled by names of properties called arguments or by this of an object literal method", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string`,
      head: `function f(m: MainViewModel) { const { arguments: x } = { arguments: 1 }; let o: { arguments: number } = { arguments: x }; return m.b + o.arguments; }`,
      body: `vm!: MainViewModel;
      render(vm: MainViewModel) {
        this.vm = vm;
        const o = { vm: { zzz: 1 }, g() { const { vm } = this; return vm.zzz; } };
        return html\`\${vm.a}\${f(vm)}\${o}\`;
      }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b"]);
  });

  it("takes the parameter type of a callee whose parameter is optional or nullable", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string`,
      head: `declare function show(m?: { readonly a: string } | null): string;`,
      body: `render(vm: MainViewModel) { return html\`\${show(vm)}\${vm.b}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.passed).toEqual(["a"]);
  });
});
