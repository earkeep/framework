/** The minimal ViewModel interface (VW-13): what the analysis says each view does with its ViewModel. */
import { describe, it, expect, afterAll } from "vitest";
import { run } from "./view_model_use_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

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
