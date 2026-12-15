import { describe, it, expect, afterEach } from "vitest";
import { DeclaredPicker } from "../src/events/declared_events";
import { DeclaredParent } from "../src/events/declared_parent";
import { mount, settle } from "./helpers";

void DeclaredParent;

type Picker = DeclaredPicker & { label: string; check(): boolean };
type Parent = DeclaredParent & HTMLElement;

const button = (el: Element, name: string) => el.querySelector<HTMLButtonElement>(`button.${name}`)!;

describe("declared events", () => {
  afterEach(() => document.body.replaceChildren());

  it("emit sends a CustomEvent that bubbles, can be cancelled and crosses shadow roots (EL-12)", () => {
    const el = mount<Picker>("x-declared-picker");
    const seen: string[] = [];
    document.body.addEventListener("back", () => seen.push("body"));
    el.addEventListener("back", (e) => e.preventDefault());
    // `check` sends back twice, bubbling, then once with bubbles: false, which stays on the element.
    expect(el.check()).toBe(false);
    expect(seen).toEqual(["body", "body"]);
  });

  it("emit takes its flags from the third argument, over the defaults (EL-12)", () => {
    const el = mount<Picker>("x-declared-picker");
    const flags: boolean[][] = [];
    el.addEventListener("back", (e) => flags.push([e.bubbles, e.cancelable, e.composed]));
    button(el, "back").click();
    button(el, "quiet").click();
    // A key that is undefined takes its default.
    button(el, "partial").click();
    expect(flags).toEqual([
      [true, true, true],
      [false, false, false],
      [true, true, false],
    ]);
  });

  it("emit of a void event has null as its detail", () => {
    const el = mount<Picker>("x-declared-picker");
    const details: unknown[] = [];
    el.addEventListener("back", (e) => details.push((e as CustomEvent).detail));
    button(el, "back").click();
    expect(details).toEqual([null]);
  });

  it("emits is a listener that sends the event with its detail (EL-13)", async () => {
    const el = mount<Picker>("x-declared-picker");
    const heard: unknown[] = [];
    document.body.addEventListener("pick", (e) => heard.push((e as CustomEvent).detail));
    button(el, "pick").click();
    expect(heard).toEqual(["x"]);
  });

  it("emits keeps its one listener over renders, and calls the newest (EL-13)", async () => {
    const el = mount<Picker>("x-declared-picker", (e) => (e.label = "a"));
    await settle();
    let count = 0;
    el.addEventListener("back", () => count++);
    el.label = "b";
    await settle();
    el.label = "c";
    await settle();
    button(el, "back").click();
    expect(count).toBe(1);
  });

  it("a parent's handler in an html template hears it, typed by the declaration", async () => {
    const el = mount<Parent>("x-declared-parent");
    await settle();
    button(el, "pick").click();
    button(el, "back").click();
    expect(el.log).toEqual(["pick:x", "click:click", "back:null", "click:click"]);
  });
});
