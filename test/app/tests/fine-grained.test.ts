import { describe, it, expect, beforeEach } from "vitest";
import { render, flush } from "@earkeep/framework/testing";
import { ListHost, listHostStats, type ListHostViewModel, type ListRow } from "../src/templates/ListHost";

const rows = (n: number): ListRow[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, label: `row ${i + 1}` }));
const labels = (el: Element, list: string) => [...el.querySelectorAll(`${list} li`)].map((li) => li.textContent);

function mount(n = 5) {
  const vm: ListHostViewModel = { rows: rows(n), selected: 0, title: "Rows" };
  const el = render(ListHost, vm);
  const reset = () => Object.assign(listHostStats, { renders: 0, rows: 0, indexedRows: 0 });
  reset();
  return { el, vm: vm as { rows: ListRow[]; selected: number; title: string }, reset };
}

beforeEach(() => document.body.replaceChildren());

describe("compiled templates update only the parts that read changed data", () => {
  it("a changed title updates its text without calling render() or rendering rows", async () => {
    const { el, vm } = mount();
    vm.title = "Renamed";
    await flush();
    expect(el.querySelector("h2")!.textContent).toBe("Renamed");
    expect(el.querySelector("h2")!.dataset.kind).toBe("list");
    expect(listHostStats).toEqual({ renders: 0, rows: 0, indexedRows: 0 });
  });

  it("selecting updates the class of the rows whose result changed, rendering no row again", async () => {
    const { el, vm } = mount();
    const before = [...el.querySelectorAll(".rows li")];
    vm.selected = 3;
    await flush();
    const after = [...el.querySelectorAll(".rows li")];
    expect(after.map((li) => li.className)).toEqual(["", "", "selected", "", ""]);
    expect(after).toEqual(before);
    expect(listHostStats).toEqual({ renders: 0, rows: 0, indexedRows: 0 });
  });

  it("a changed label updates that row's text only", async () => {
    const { el, vm } = mount();
    vm.rows[1].label = "changed";
    await flush();
    expect(labels(el, ".rows")).toEqual(["row 1", "changed", "row 3", "row 4", "row 5"]);
    expect(labels(el, ".indexed")[1]).toBe("1: changed");
    expect(listHostStats).toEqual({ renders: 0, rows: 0, indexedRows: 0 });
  });

  it("swapping moves the two rows without rendering any row again, unless it renders its index", async () => {
    const { el, vm } = mount();
    const before = [...el.querySelectorAll(".rows li")];
    [vm.rows[1], vm.rows[3]] = [vm.rows[3], vm.rows[1]];
    await flush();
    const after = [...el.querySelectorAll(".rows li")];
    expect(labels(el, ".rows")).toEqual(["row 1", "row 4", "row 3", "row 2", "row 5"]);
    expect(after[1]).toBe(before[3]);
    expect(after[3]).toBe(before[1]);
    expect(listHostStats.rows).toBe(0);
    // The index list renders the two rows whose index changed.
    expect(labels(el, ".indexed")).toEqual(["0: row 1", "1: row 4", "2: row 3", "3: row 2", "4: row 5"]);
    expect(listHostStats.indexedRows).toBe(2);
  });

  it("removing a row renders no other row, except those whose index shifted in the index list", async () => {
    const { el, vm } = mount();
    vm.rows.splice(1, 1);
    await flush();
    expect(labels(el, ".rows")).toEqual(["row 1", "row 3", "row 4", "row 5"]);
    expect(listHostStats.rows).toBe(0);
    expect(labels(el, ".indexed")).toEqual(["0: row 1", "1: row 3", "2: row 4", "3: row 5"]);
    expect(listHostStats.indexedRows).toBe(3);
  });

  it("reversing moves rows without rendering them again", async () => {
    const { el, vm } = mount();
    const before = [...el.querySelectorAll(".rows li")];
    vm.rows.reverse();
    await flush();
    expect(labels(el, ".rows")).toEqual(["row 5", "row 4", "row 3", "row 2", "row 1"]);
    expect([...el.querySelectorAll(".rows li")]).toEqual(before.reverse());
    expect(listHostStats.rows).toBe(0);
  });

    it("rotating moves one row without rendering any", async () => {
    const { el, vm } = mount();
    const first = el.querySelector(".rows li");
    vm.rows.push(vm.rows.shift()!);
    await flush();
    expect(labels(el, ".rows")).toEqual(["row 2", "row 3", "row 4", "row 5", "row 1"]);
    expect([...el.querySelectorAll(".rows li")].at(-1)).toBe(first);
    expect(listHostStats.rows).toBe(0);
  });

    it("adding rows renders only the new ones", async () => {
    const { el, vm } = mount();
    vm.rows.push({ id: 6, label: "row 6" });
    await flush();
    expect(labels(el, ".rows").at(-1)).toBe("row 6");
    expect(listHostStats.rows).toBe(1);
  });

  it("a removed element stops updating", async () => {
    const { el, vm } = mount();
    const label = el.querySelector(".rows li")!;
    el.remove();
    await flush();
    vm.rows[0].label = "after removal";
    vm.title = "after removal";
    await flush();
    expect(label.textContent).toBe("row 1");
    expect(listHostStats.rows).toBe(0);
  });
});
