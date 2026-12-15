import { describe, expect, it } from "vitest";
import { HeldView, PropsOnly, type HeldViewViewModel } from "../src/events/held_view";
import { captureErrors, render, mount, settle } from "./helpers";

void PropsOnly;

describe("the ViewModel and props a view element holds for its methods", () => {
  it("reach a method passed by path through this.vm and this.props (VW-14)", async () => {
    const vm = { name: "a", rename: (name: string) => void (vm.name = name) };
    const el = render(HeldView, vm, { suffix: "!" });
    await settle();
    (el.querySelector(".rename") as HTMLElement).click();
    expect(vm.name).toBe("a:click!");
  });

  it("see the props as they are now (VW-14, EL-15)", async () => {
    const vm = { name: "a", rename: (name: string) => void (vm.name = name) };
    const el = render(HeldView, vm, { suffix: "!" }) as HTMLElement & { suffix: string };
    await settle();
    el.suffix = "?";
    (el.querySelector(".rename") as HTMLElement).click();
    expect(vm.name).toBe("a:click?");
  });

  it("throw when the ViewModel is read before it is there, and isSetUp says so", () => {
    const loose = document.createElement((HeldView as unknown as { tag: string }).tag) as HeldView;
    expect(loose.current()).toBeNull();
    expect(() => loose.early()).toThrow(/this\.vm was read before its ViewModel is there/);
  });

  it("keep the last ViewModel after teardown, for a method that awaited", async () => {
    const vm = { name: "a", rename: (name: string) => void (vm.name = name) };
    const el = render(HeldView, vm, {}) as HeldView;
    await settle();
    el.remove();
    expect(el.early()).toBe("a");
  });

  it("forget the old ViewModel when the view connects again and cannot get one", async () => {
    const vm = { name: "a", rename: (name: string) => void (vm.name = name) };
    const el = render(HeldView, vm, {}) as HeldView;
    await settle();
    el.remove();
    await settle();
    captureErrors(() => document.body.append(el));
    expect(() => el.early()).toThrow(/nothing provides it|could not get/);
    el.remove();
  });

  it("throw the failure itself when the ViewModel could not be had", () => {
    const loose = document.createElement((HeldView as unknown as { tag: string }).tag) as HeldView;
    captureErrors(() => document.body.append(loose));
    expect(() => loose.early()).toThrow(/nothing provides it|could not get/);
    loose.remove();
  });

  it("give a ui element its props (EL-15)", async () => {
    const el = mount<PropsOnly & { label: string }>((PropsOnly as unknown as { tag: string }).tag, (e) => (e.label = "hi"));
    await settle();
    (el.querySelector(".go") as HTMLElement).click();
    expect(el.seen).toBe("hi");
  });
});
