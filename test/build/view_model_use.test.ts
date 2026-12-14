/** The minimal ViewModel interface (VW-13): what the analysis says each view does with its ViewModel. */
import { describe, it, expect, afterAll } from "vitest";
import { Project } from "../../src/vite/analyze.ts";
import { cleanup, framework, writeProject, type Files } from "./helpers.ts";

afterAll(cleanup);

const options = { include: "src/**/*.ts", stories: "src/**/*.stories.ts", tagPrefix: "x", mode: "production" };

interface Setup {
  /** Members of `MainViewModel`. */
  vm: string;
  /** Members of `MainView`'s class body. */
  body: string;
  /** Other files. */
  extra?: Files;
  /** Lines before the interface. */
  head?: string;
  /** `extends …` for the interface. */
  ext?: string;
  /** What the view extends. */
  base?: string;
}

/** One view, `MainView`, in src/main.ts, over the interface and the class body given. */
function run({ vm, body, extra = {}, head = "", ext = "", base = "ViewElement<MainViewModel>" }: Setup) {
  const root = writeProject({
    "index.html": `<!doctype html><html><body><x-main></x-main></body></html>`,
    "src/main.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
${head}
export interface MainViewModel ${ext} { ${vm} }
@container<[], []>()
export class MainView extends ${base} {
  ${body}
}`,
    ...extra,
  });
  const analysis = new Project(root, options).analysis();
  const use = analysis.viewModelUse.find((u) => u.view.cls.name === "MainView")!;
  return { analysis, use, errors: analysis.errors.filter((e) => /MainViewModel\.|whole MainViewModel/.test(e)) };
}

describe("a view that uses its whole interface", () => {
  it("is correct when reads are readonly, writes are mutable and methods are called", () => {
    const { use, errors } = run({
      vm: `readonly title: string; draft: string; save(): void; readonly load: () => void; counter: number`,
      body: `render(vm: MainViewModel) {
        return html\`<h1>\${vm.title}</h1>
          <input .value=\${vm.draft} @input=\${(e: Event) => (vm.draft = (e.target as HTMLInputElement).value)}>
          <button @click=\${() => vm.save()}>Save</button><button @click=\${vm.load}>Load</button>
          <p @click=\${() => vm.counter++}></p>\`;
      }`,
    });
    expect(errors).toEqual([]);
    expect(use.viewModel).toBe("MainViewModel");
    expect(use.read).toEqual(["counter", "draft", "load", "title"]);
    expect(use.written).toEqual(["counter", "draft"]);
    expect(use.called).toEqual(["save"]);
    expect(use.passed).toEqual([]);
    expect(use.unused).toEqual([]);
    expect(use.mutableButOnlyRead).toEqual([]);
    expect(use.escaped).toBeUndefined();
    expect(use.members.title).toEqual({ kind: "property", readonly: true });
    expect(use.members.draft).toEqual({ kind: "property", readonly: false });
    expect(use.members.save).toEqual({ kind: "method", readonly: false });
  });

  it("counts a compound assignment as a read and a write, a plain one as a write only", () => {
    const { use, errors } = run({
      vm: `count: number; total: number`,
      body: `render(vm: MainViewModel) { vm.count += 1; vm.total = 2; return html\`\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["count"]);
    expect(use.written).toEqual(["count", "total"]);
  });

  it("treats a getter without a setter as readonly, and reads a negated member as a read", () => {
    const { use, errors } = run({
      vm: `get title(): string; readonly flag: boolean`,
      body: `render(vm: MainViewModel) { return html\`\${vm.title}\${!vm.flag}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.members.title.readonly).toBe(true);
    expect(use.read).toEqual(["flag", "title"]);
  });

  it("sees the members an interface inherits", () => {
    const { use, errors } = run({
      vm: `readonly own: string`,
      ext: "extends Parent",
      head: `interface Parent { readonly inherited: string; unused: string }`,
      body: `render(vm: MainViewModel) { return html\`\${vm.own}\${vm.inherited}\`; }`,
    });
    expect(Object.keys(use.members).sort()).toEqual(["inherited", "own", "unused"]);
    expect(errors).toEqual([expect.stringMatching(/MainViewModel\.unused is never used/)]);
  });
});

describe("an interface that holds more than the view uses", () => {
  it("names a member nothing uses", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string; gone(): void`,
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\${vm.b}\`; }`,
    });
    expect(use.unused).toEqual(["gone"]);
    expect(errors).toEqual([expect.stringMatching(/MainViewModel\.gone is never used by MainView \(src\/main\.ts\).*remove it/)]);
  });

  it("names a property that is only read and not readonly", () => {
    const { use, errors } = run({
      vm: `title: string; draft: string`,
      body: `render(vm: MainViewModel) { vm.draft = "x"; return html\`\${vm.title}\`; }`,
    });
    expect(use.mutableButOnlyRead).toEqual(["title"]);
    expect(errors).toEqual([expect.stringMatching(/MainViewModel\.title is only read by MainView.*readonly/)]);
  });

  it("accepts a mutable property that is only written", () => {
    const { errors } = run({ vm: `draft: string`, body: `render(vm: MainViewModel) { vm.draft = "x"; return html\`\`; }` });
    expect(errors).toEqual([]);
  });

  it("accepts a method that is passed as a handler", () => {
    const { errors } = run({ vm: `save(): void`, body: `render(vm: MainViewModel) { return html\`<b @click=\${vm.save}></b>\`; }` });
    expect(errors).toEqual([]);
  });

  it("counts every member as unused when render takes no ViewModel", () => {
    const { use } = run({ vm: `readonly a: string`, body: `render() { return html\`\`; }` });
    expect(use.unused).toEqual(["a"]);
  });
});

describe("how the view reaches the ViewModel", () => {
  it("follows rendered() and a private helper that is handed vm", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string; readonly c: string; go(): void`,
      body: `render(vm: MainViewModel) { return html\`\${this.#row(vm)}\`; }
      #row(m: MainViewModel) { return html\`\${m.a}\${m.b}\`; }
      protected rendered(vm: MainViewModel) { vm.go(); void vm.c; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b", "c"]);
    expect(use.called).toEqual(["go"]);
  });

  it("follows connected(vm, props, signal), a use there counting as a use and a write", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string; refresh(): void; n: number`,
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\`; }
      protected connected(vm: MainViewModel, props: {}, signal: AbortSignal) {
        watch(() => vm.b, () => vm.refresh(), { signal });
        vm.n = 1;
      }`,
      head: `import { watch } from "@earkeep/framework";`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toContain("b");
    expect(use.called).toEqual(["refresh"]);
    expect(use.unused).toEqual([]);
  });

  it("ignores a connected() that takes nothing", () => {
    const { errors } = run({
      vm: `readonly a: string`,
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\`; }\n protected connected() {}`,
    });
    expect(errors).toEqual([]);
  });

  it("ignores a rendered() that takes nothing", () => {
    const { errors } = run({
      vm: `readonly a: string`,
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\`; }\n protected rendered() {}`,
    });
    expect(errors).toEqual([]);
  });

  it("follows a function in another file, a destructured local, an alias and wrapped references", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string; readonly c: string; readonly d: string`,
      head: `import { parts } from "./parts.ts";`,
      body: `render(vm: MainViewModel) {
        const same = vm;
        const { c } = vm;
        return html\`\${parts(vm)}\${same.d}\${c}\${(vm as MainViewModel).a}\${vm!.a}\${(vm)["a"]}\`;
      }`,
      extra: {
        "src/parts.ts": `import { html } from "@earkeep/framework"; import type { MainViewModel } from "./main.ts";
export const parts = ({ b }: MainViewModel) => html\`\${b}\`;`,
      },
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b", "c", "d"]);
  });

  it("reads a destructured render parameter", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string`,
      body: `render({ a, b: renamed }: MainViewModel) { return html\`\${a}\${renamed}\`; }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b"]);
  });

  it("follows a function once, even when it calls itself", () => {
    const { use, errors } = run({
      vm: `readonly a: string`,
      body: `render(vm: MainViewModel) { return html\`\${this.#loop(vm)}\`; }
       #loop(vm: MainViewModel): string { return vm.a + this.#loop(vm) + this.#loop(vm); }`,
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a"]);
  });

  it("counts what the views it extends use", () => {
    const { use, errors } = run({
      vm: `readonly a: string; readonly b: string`,
      head: `import { Shared } from "./shared.ts";`,
      base: "Shared",
      body: `render(vm: MainViewModel) { return html\`\${super.render(vm)}\${vm.b}\`; }`,
      extra: {
        "src/shared.ts": `import { ViewElement, html } from "@earkeep/framework"; import type { MainViewModel } from "./main.ts";
export abstract class Shared extends ViewElement<MainViewModel> { render(vm: MainViewModel) { return html\`\${vm.a}\`; } }`,
      },
    });
    expect(errors).toEqual([]);
    expect(use.read).toEqual(["a", "b"]);
  });
});

/** A project that resolves the framework's types, which `this.vm` needs: it is the getter `ViewElement` declares. */
const typed: Files = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      experimentalDecorators: true,
      paths: { "@earkeep/framework": [`${framework}index.ts`], "@earkeep/framework/*": [`${framework}*.ts`] },
    },
  }),
};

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

describe("a ViewModel held by an object", () => {
  const vm = `readonly a: string; readonly b: string; readonly c: string`;

  it("is followed through a function that takes the object, its property, a destructuring and an alias", () => {
    const { use, errors } = run({
      vm,
      head: `
        interface Ctx { vm: MainViewModel; n: number }
        function viaProperty(w: Ctx) { return w.vm.a + w["vm"].a + w["n"] + w.n; }
        function viaDestructure({ vm, n }: Ctx) { return vm.b + n; }
        function viaLocal(w: Ctx) { const { vm: m, n } = w; const alias = w; return m.c + n + viaProperty(alias); }
        function viaParen(w: Ctx) { return (w).vm.a; }`,
      body: `render(vm: MainViewModel) {
        const ctx = { vm, n: 1 };
        return html\`\${viaProperty({ vm, n: 1 })}\${viaDestructure({ vm: vm, n: 1 })}\${viaLocal(ctx)}\${viaParen({ "vm": vm, n: 1 } as Ctx)}\`;
      }`,
    });
    expect(errors).toEqual([]);
    expect(use.escaped).toBeUndefined();
    expect(use.read).toEqual(["a", "b", "c"]);
  });

  it("reports an unused member when the object it is held by is followed", () => {
    const { errors } = run({
      vm,
      head: `function one(w: { vm: MainViewModel }) { return w.vm.a; }`,
      body: `render(vm: MainViewModel) { return html\`\${one({ vm })}\${vm.b}\`; }`,
    });
    expect(errors).toEqual([expect.stringMatching(/MainViewModel\.c is never used/)]);
  });

  it("fails the build when the object is used as a value, spread, or its members are chosen at run time", () => {
    const cases: [string, RegExp][] = [
      [`function f(w: Ctx) { return [w]; }`, /holds it is used as a value/],
      [`function f(w: Ctx) { return (w as unknown as () => string)(); }`, /holds it is used as a value/],
      [`function f(w: Ctx) { const { n, ...rest } = w; return rest; }`, /spread or destructured/],
      [`function f(w: Ctx) { const { ["vm"]: x } = w; return x.a; }`, /spread or destructured/],
      [`function f(w: Ctx) { const k = "vm" as keyof Ctx; return w[k]; }`, /chosen at run time/],
      [`function f(w: Ctx) { return loose(w); }`, /holds it is handed to loose/],
    ];
    for (const [fn, reason] of cases) {
      const { errors, use } = run({
        vm,
        head: `interface Ctx { vm: MainViewModel; n: number } declare function loose(x: unknown): string; ${fn}`,
        body: `render(vm: MainViewModel) { return html\`\${f({ vm, n: 1 })}\${vm.a}\`; }`,
      });
      expect(errors).toHaveLength(1);
      expect(use.escaped).toMatch(reason);
    }
  });

  it("fails the build when the object goes anywhere but an argument or a local", () => {
    for (const code of [
      `const kept = [{ vm }]; void kept;`,
      `void ({ vm }).n;`,
      `void { ["a" + "b"]: vm };`,
      `(({ vm }) as unknown as () => void)();`,
    ]) {
      const { errors, use } = run({
        vm,
        body: `render(vm: MainViewModel) { ${code} return html\`\${vm.a}\`; }`,
      });
      expect({ code, errors }).toEqual({ code, errors: [expect.anything()] });
      expect(use.escaped).toMatch(/used as a value/);
    }
  });

  it("is followed through a constructor with a body", () => {
    const { errors } = run({
      vm: `readonly a: string`,
      head: `class Holder { constructor(w: { vm: MainViewModel }) { void w.vm.a; } }`,
      body: `render(vm: MainViewModel) { new Holder({ vm }); return html\`\`; }`,
    });
    expect(errors).toEqual([]);
  });
});

describe("the analysis data", () => {
  it("has one entry per view element, and none for a UI element", () => {
    const { analysis } = run({
      vm: `readonly a: string`,
      body: `render(vm: MainViewModel) { return html\`\${vm.a}\`; }`,
      extra: {
        "src/chip.ts": `import { UIElement, html } from "@earkeep/framework"; export class ChipElement extends UIElement<{ label: string }> { render({ label }: { label: string }) { return html\`\${label}\`; } }`,
      },
    });
    expect(analysis.viewModelUse.map((u) => u.view.cls.name)).toEqual(["MainView"]);
  });
});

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
