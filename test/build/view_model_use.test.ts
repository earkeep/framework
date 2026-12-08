/** The minimal ViewModel interface (VW-13): what the analysis says each view does with its ViewModel. */
import { describe, it, expect, afterAll } from "vitest";
import { Project } from "../../src/vite/analyze.ts";
import { cleanup, writeProject, type Files } from "./helpers.ts";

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
