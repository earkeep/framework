import { describe, it, expect, afterEach, vi } from "vitest";
import { provide } from "@earkeep/framework";
import { CounterPanel, type CounterPanelViewModel } from "../src/components/counter_panel";
import type { Backend } from "../src/overlays/types";
import { mount, settle, text } from "./helpers";

const panel = (count: number): CounterPanelViewModel => ({ count, doubled: count * 2, increment: () => {} });

describe("provide", () => {
  afterEach(() => document.body.replaceChildren());

  it("answers the elements of one class inside a host with the view model given (DI-18)", async () => {
    const host = mount("div");
    provide(host, CounterPanel, panel(3));
    const el = mount("x-counter-panel", undefined, host);
    await settle();
    expect(text(el.querySelector(".count"))).toBe("3");
    expect(text(el.querySelector(".doubled"))).toBe("6");
  });

  it("asks a function each time an element asks, and answers no more once disposed (DI-18)", async () => {
    const host = mount("div");
    let count = 1;
    const stop = provide(host, CounterPanel, () => panel(count++));
    const first = mount("x-counter-panel", undefined, host);
    const second = mount("x-counter-panel", undefined, host);
    await settle();
    expect(text(first.querySelector(".count"))).toBe("1");
    expect(text(second.querySelector(".count"))).toBe("2");
    stop();
    // Nothing above provides it now: the element says so as it connects.
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => (errors.push(e.error), e.preventDefault());
    window.addEventListener("error", onError);
    mount("x-counter-panel", undefined, host);
    window.removeEventListener("error", onError);
    expect(errors.length).toBe(1);
  });

  it("supplies an instance for a type, as an app's entry hands its root a boundary (DI-16)", async () => {
    const host = mount("div");
    const backend: Backend = { name: "entry", load: async () => ["ann"] };
    const stop = provide<Backend>(host, backend);
    const shelf = mount("x-shelf", undefined, host);
    // The shelf's services are a fetch of their own the first time in a browser.
    await vi.waitFor(() => expect(text(shelf.querySelector(".greeting"))).toBe("hello shelf of 1"));
    stop();
  });

  it("needs the type argument, which the plugin turns into the token (DI-16)", () => {
    expect(() => (provide as (host: Element, instance: unknown) => unknown)(document.body, {})).toThrow(/needs its type argument/);
  });
});
