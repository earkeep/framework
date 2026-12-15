import { describe, it, expect } from "vitest";
import { appMembership, packageRegions, type EdgeKind, type GraphData, type GraphNode, type NodeKind } from "../../../src/graph.ts";
import { layoutRegions, CLUSTER_PAD, CLUSTER_TITLE, REGION_GAP, REGION_PAD, REGION_TITLE } from "../../../src/graph_layout.ts";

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
    expect(lay.placed.get("a")!.x).toBe(REGION_PAD + CLUSTER_PAD);
    expect(lay.placed.get("a")!.y).toBe(REGION_TITLE + REGION_PAD + CLUSTER_TITLE + CLUSTER_PAD);
    // The clusters move with their region.
    expect(lay.clusters[0]).toMatchObject({ key: "view", x: REGION_PAD, y: REGION_TITLE + REGION_PAD });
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
    expect(layoutRegions(data([], []), groups, groupOf)).toEqual({ placed: new Map(), clusters: [], regions: [], width: 0, height: 0 });
  });
});

describe("the package regions (GAL-21)", () => {
  const inPackage = (id: string, kind: NodeKind, pkg?: string): GraphNode => ({ ...node(id, kind), ...(pkg ? { package: pkg } : {}) });
  const named = data(
    [
      inPackage("lib", "ui", "@t/ui"),
      inPackage("a", "view", "@t/one-app"),
      inPackage("b", "view", "@t/two-app"),
      inPackage("doc", "ui", "@t/doc"),
      inPackage("doc2", "ui", "@t/doc"),
      inPackage("out", "boundary"),
    ],
    [],
  );

  it("puts the packages of the apps first in their order, the others by name, and the nodes with none last", () => {
    const apps = [
      { name: "Two", root: "b", id: "b" },
      { name: "One", root: "a", id: "a" },
    ];
    expect(packageRegions(named, apps)).toEqual([
      { key: "@t/two-app", label: "@t/two-app" },
      { key: "@t/one-app", label: "@t/one-app" },
      { key: "@t/doc", label: "@t/doc" },
      { key: "@t/ui", label: "@t/ui" },
      { key: "", label: "No package" },
    ]);
  });

  it("leaves out the package of an app whose root names none, and the last region when every node has a package", () => {
    const apps = [{ name: "Out", root: "out", id: "out" }];
    expect(packageRegions(named, apps).map((r) => r.key)).toEqual(["@t/doc", "@t/one-app", "@t/two-app", "@t/ui", ""]);
    expect(packageRegions(data([inPackage("x", "view", "@t/x")], []), []).map((r) => r.key)).toEqual(["@t/x"]);
  });

  it("makes no region when no node names a package", () => {
    expect(packageRegions(g, [])).toEqual([]);
  });
});
