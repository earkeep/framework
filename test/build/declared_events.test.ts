/** Events an element declares, bound in an `html` template: the build checks the name and the handler's event. */
import { describe, it, expect, afterAll } from "vitest";
import { project, built } from "./declared_events_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("events bound on an element that declares events", () => {
  it("accepts a declared event with a handler that takes its CustomEvent, or any wider event (EL-14)", async () => {
    const root = project(
      `html\`
      <x-picker @pick=\${(e: CustomEvent<string>) => e.detail} @back=\${vm.back}></x-picker>
      <x-picker @pick=\${vm.pickEvent}></x-picker>
      <x-picker @pick=\${(e: Event) => e.type}></x-picker>
      <x-picker @back=\${() => 1}></x-picker>
      <x-picker @pick=\${{ handleEvent(e: CustomEvent<string>) { e.detail; } }}></x-picker>
      <x-picker @pick=\${null}></x-picker>
      <x-picker @pick=\${(...all: unknown[]) => all}></x-picker>
      <x-picker @pick=\${logAny}></x-picker>
      <x-picker @pick=\${union}></x-picker>
      <x-picker @pick=\${(e: CustomEvent<string> & { currentTarget: HTMLElement }) => e.detail}></x-picker>\``,
      "function logAny<T>(x: T) { void x; }\ndeclare const union: ((e: CustomEvent<string>) => void) | ((e: Event, x: number) => void);",
    );
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("refuses an event the element does not declare, naming the ones it does (EL-11)", async () => {
    const root = project(`html\`<x-picker @pik=\${() => 1}></x-picker>\``);
    await expect(built(root)).rejects.toThrow(/<x-picker> emits no "pik": the events it declares are pick, back\./);
  });

  it("refuses a handler that cannot take the event's CustomEvent (EL-14)", async () => {
    for (const handler of [
      "(e: CustomEvent<number>) => e.detail",
      "(e: MouseEvent) => e.button",
      "vm.pick",
      "{ handleEvent(e: KeyboardEvent) {} }",
    ]) {
      const root = project(`html\`<x-picker @pick=\${${handler}}></x-picker>\``);
      await expect(built(root)).rejects.toThrow(/The handler of @pick on <x-picker> does not take the CustomEvent declared for it/);
    }
  });

  it("takes an event a descendant sends up when some element declares it, checking the handler against it (EL-14)", async () => {
    const ok = project(`html\`<x-picker @act=\${(e: CustomEvent<string>) => e.detail}><x-row></x-row></x-picker>\``);
    await expect(built(ok)).resolves.toBeUndefined();
    // Another element declaring the name with another detail does not make this handler wrong.
    const other = project(`html\`<x-picker @act=\${(e: CustomEvent<number>) => e.detail}><x-count></x-count></x-picker>\``);
    await expect(built(other)).resolves.toBeUndefined();
    const wrong = project(`html\`<x-picker @act=\${(e: CustomEvent<boolean>) => e.detail}><x-row></x-row></x-picker>\``);
    await expect(built(wrong)).rejects.toThrow(/The handler of @act on <x-picker> does not take the CustomEvent declared for it/);
    const nobody = project(`html\`<x-picker @nobody=\${() => 1}></x-picker>\``);
    await expect(built(nobody)).rejects.toThrow(/emits no "nobody".*No element of the project declares it either/);
  });

  it("knows the events of the DOM when the element overrides addEventListener", async () => {
    const root = project(`html\`<x-loud @click=\${(e: MouseEvent) => e.button} @loud=\${() => 1}></x-loud>\``);
    await expect(built(root)).resolves.toBeUndefined();
  });

  it("takes a handler that writes the detail of an event with none as null, undefined or void", async () => {
    const root = project(
      `html\`<x-picker @back=\${(e: CustomEvent<null>) => e.detail}></x-picker>
      <x-picker @back=\${(e: CustomEvent<void>) => e.detail}></x-picker>
      <x-picker @back=\${(e: CustomEvent<undefined>) => e.detail}></x-picker>\``,
    );
    await expect(built(root)).resolves.toBeUndefined();
  });
});
