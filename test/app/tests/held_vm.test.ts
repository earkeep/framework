import { describe, expect, it } from "vitest";
import { HeldView, PropsOnly, type HeldViewViewModel } from "../src/events/held_view";
import { render, mount, settle } from "./helpers";

void PropsOnly;

describe("the ViewModel and props a view element holds for its methods", () => {
  it("reach a method passed by path through this.vm and this.props", async () => {
    const vm = { name: "a", rename: (name: string) => void (vm.name = name) };
    const el = render(HeldView, vm, { suffix: "!" });
    await settle();
    (el.querySelector(".rename") as HTMLElement).click();
    expect(vm.name).toBe("a:click!");
  });

  it("see the props as they are now", async () => {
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

  it("give a ui element its props", async () => {
    const el = mount<PropsOnly & { label: string }>((PropsOnly as unknown as { tag: string }).tag, (e) => (e.label = "hi"));
    await settle();
    (el.querySelector(".go") as HTMLElement).click();
    expect(el.seen).toBe("hi");
  });
});
