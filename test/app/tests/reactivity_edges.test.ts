/** Reactivity in the less common cases: effects stopped mid-change, selectors over many keys, changes that change nothing. */
import { describe, it, expect } from "vitest";
import { effect, itemsOf, reactive, selector } from "../../../src/reactivity.ts";
import { flush, flushRenders } from "../../../src/scheduler.ts";

describe("effects", () => {
  it("does not run an effect stopped by another one reacting to the same change", () => {
    const state = reactive({ n: 0 });
    const seen: string[] = [];
    let stopSecond = () => {};
    effect(() => {
      seen.push(`first ${state.n}`);
      if (state.n === 1) stopSecond();
    });
    stopSecond = effect(() => void seen.push(`second ${state.n}`));
    state.n = 1;
    flush();
    expect(seen).toEqual(["first 0", "second 0", "first 1"]);
  });
});

describe("selectors", () => {
  it("notifies only who asked about the previous key when the new one nobody asked about", async () => {
    const state = reactive({ selected: "a" });
    const isSelected = selector(() => state.selected);
    const seen: boolean[] = [];
    effect(() => void seen.push(isSelected("a")));
    state.selected = "nobody";
    await flushRenders();
    expect(seen).toEqual([true, false]);
  });

  it("keeps the keys still followed when it drops the ones nobody follows", async () => {
    const state = reactive({ selected: 0 });
    const isSelected = selector(() => state.selected);
    const seen: boolean[] = [];
    effect(() => {
      for (let i = 0; i < 80; i++) isSelected(i);
      seen.push(isSelected(5));
    });
    state.selected = 5;
    await flushRenders();
    expect(seen).toEqual([false, true]);
  });
});

describe("observable data", () => {
  it("lists the items of an iterable that is not an array", () => {
    expect(itemsOf(new Set([1, 2]))).toEqual([1, 2]);
  });

  it("notifies nothing for changes that change nothing", () => {
    const list = reactive([1, 2, 3]);
    const record = reactive<Record<string, number>>({ a: 1 });
    const map = reactive(new Map([["k", 1]]));
    let runs = 0;
    effect(() => {
      runs++;
      void list.length;
      void list[0];
      void record.a;
      void Object.keys(record);
      void map.get("k");
      void map.size;
    });
    list.length = 3;
    delete record.missing;
    map.set("k", 1);
    map.delete("missing");
    expect(runs).toBe(1);
  });
});
