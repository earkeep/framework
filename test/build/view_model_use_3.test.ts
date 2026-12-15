/** The minimal ViewModel interface (VW-13): what the analysis says each view does with its ViewModel. */
import { describe, it, expect, afterAll } from "vitest";
import { run } from "./view_model_use_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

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
