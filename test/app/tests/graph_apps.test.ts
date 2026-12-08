import { describe, it, expect } from "vitest";
import { appMembership, type EdgeKind, type GraphData, type GraphNode, type NodeKind } from "../../../src/graph.ts";
import { layoutRegions, REGION_GAP, REGION_PAD, REGION_TITLE } from "../../../src/graph_layout.ts";

const node = (id: string, kind: NodeKind): GraphNode => ({ id, kind, name: id });
const data = (nodes: GraphNode[], edges: [string, string, EdgeKind][]): GraphData => ({
  dir: "/",
  root: null,
  nodes,
  edges: edges.map(([from, to, kind]) => ({ from, to, kind })),
  errors: [],
});

// Two apps sharing a button, a service only the second one provides, and a view nobody renders.
const g = data(
  [node("a", "view"), node("b", "view"), node("btn", "ui"), node("svc", "service"), node("orphan", "view")],
  [
    ["a", "btn", "renders"],
    ["b", "btn", "renders"],
    ["b", "svc", "provides"],
  ],
);

describe("which apps reach a box", () => {
  it("lists the apps by the order they were named, finding a root by id or by class name", () => {
    const { apps, of } = appMembership(g, [
      { name: "One", root: "a" },
      { name: "Two", root: "b" },
    ]);
    expect(apps.map((a) => [a.name, a.id])).toEqual([
      ["One", "a"],
      ["Two", "b"],
    ]);
    expect(Object.fromEntries(of)).toEqual({ a: [0], b: [1], btn: [0, 1], svc: [1], orphan: [] });
  });

  it("drops an app whose root is not a view in the graph", () => {
    const { apps, of } = appMembership(g, [
      { name: "Gone", root: "nothing" },
      { name: "Service", root: "svc" },
      { name: "Two", root: "b" },
    ]);
    expect(apps.map((a) => a.name)).toEqual(["Two"]);
    expect(of.get("btn")).toEqual([0]);
  });
});

describe("the regions", () => {
  const groupOf = (id: string) => (id === "btn" ? "shared" : id === "orphan" ? "none" : id === "a" ? "0" : "1");
  const groups = [
    { key: "0", label: "One" },
    { key: "1", label: "Two" },
    { key: "shared", label: "Shared" },
    { key: "none", label: "Rest" },
    { key: "empty", label: "Nothing here" },
  ];

  it("stacks each group's block under a row for titles, and leaves out an empty group", () => {
    const lay = layoutRegions(g, groups, groupOf);
    expect(lay.regions.map((r) => r.label)).toEqual(["One", "Two", "Shared", "Rest"]);
    const [one, two] = lay.regions;
    expect(one.x).toBe(0);
    expect(one.y).toBe(REGION_TITLE);
    expect(two.y).toBe(one.y + one.h + REGION_GAP + REGION_TITLE);
    expect(lay.placed.get("a")!.x).toBe(REGION_PAD);
    expect(lay.placed.get("a")!.y).toBe(REGION_TITLE + REGION_PAD);
    // A box is inside the frame of its region.
    for (const [id, r] of [
      ["b", two],
      ["svc", two],
    ] as const) {
      const p = lay.placed.get(id)!;
      expect(p.x).toBeGreaterThanOrEqual(r.x);
      expect(p.x + p.w).toBeLessThanOrEqual(r.x + r.w);
      expect(p.y).toBeGreaterThanOrEqual(r.y);
      expect(p.y + p.h).toBeLessThanOrEqual(r.y + r.h);
    }
    const last = lay.regions[3];
    expect(lay.width).toBe(Math.max(...lay.regions.map((r) => r.w)));
    expect(lay.height).toBe(last.y + last.h);
  });

  it("lays out nothing for no nodes", () => {
    expect(layoutRegions(data([], []), groups, groupOf)).toEqual({ placed: new Map(), regions: [], width: 0, height: 0 });
  });
});
