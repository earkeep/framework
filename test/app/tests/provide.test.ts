import { describe, it, expect, afterEach } from "vitest";
import { provide } from "@earkeep/framework";
import { CounterPanel, type CounterPanelViewModel } from "../src/components/CounterPanel";
import { mount, settle, text } from "./helpers";

const panel = (count: number): CounterPanelViewModel => ({ count, doubled: count * 2, increment: () => {} });

describe("provide", () => {
  afterEach(() => document.body.replaceChildren());

  it("answers the elements of one class inside a host with the view model given", async () => {
    const host = mount("div");
    provide(host, CounterPanel, panel(3));
    const el = mount("x-counter-panel", undefined, host);
    await settle();
    expect(text(el.querySelector(".count"))).toBe("3");
    expect(text(el.querySelector(".doubled"))).toBe("6");
  });

  it("asks a function each time an element asks, and answers no more once disposed", async () => {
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
});
