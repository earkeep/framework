import { describe, it, expect } from "vitest";
import type { EdgeKind, GraphData, GraphNode, NodeKind } from "../../../src/graph.ts";
import {
  clusterOf,
  clusterTitleWidth,
  layout,
  nodeWidth,
  CLUSTER_PAD,
  CLUSTER_TITLE,
  LAYER_GAP,
  MAX_ROW,
  NODE_HEIGHT,
} from "../../../src/graph_layout.ts";

const node = (id: string, kind: NodeKind, name = id): GraphNode => ({ id, kind, name });
const data = (nodes: GraphNode[], edges: [string, string, EdgeKind][]): GraphData => ({
  dir: "/",
  root: null,
  nodes,
  edges: edges.map(([from, to, kind]) => ({ from, to, kind })),
  errors: [],
});

describe("the layers", () => {
  const g = data(
    [
      node("app", "view"),
      node("list", "view"),
      node("row", "view"),
      node("badge", "ui"),
      node("AppVM", "viewmodel"),
      node("AppVMImpl", "service"),
      node("Store", "service"),
      node("Backend", "boundary"),
    ],
    [
      ["app", "list", "renders"],
      ["list", "row", "renders"],
      ["row", "badge", "renders"],
      ["app", "badge", "renders"],
      ["app", "AppVM", "uses"],
      ["app", "AppVMImpl", "provides"],
      ["AppVMImpl", "AppVM", "implements"],
      ["AppVMImpl", "Store", "depends"],
      ["Store", "Backend", "depends"],
    ],
  );
  const { placed } = layout(g);
  const layerOf = (id: string) => placed.get(id)!.layer;

  it("puts a view one layer below the view that renders it, and below its deepest parent", () => {
    expect([layerOf("app"), layerOf("list"), layerOf("row"), layerOf("badge")]).toEqual([0, 1, 2, 3]);
  });

  it("keeps a view model on its view's layer, and an implementation and what it takes below", () => {
    expect(layerOf("AppVM")).toBe(0);
    expect(layerOf("AppVMImpl")).toBe(1);
    expect(layerOf("Store")).toBe(2);
    expect(layerOf("Backend")).toBe(3);
  });

  it("keeps a service a view uses on its layer, and one its container also provides a layer below", () => {
    const plain = data([node("v", "view"), node("s", "service")], [["v", "s", "uses"]]);
    expect(layout(plain).placed.get("s")!.layer).toBe(0);
    const provided = { ...plain, edges: [{ ...plain.edges[0], provided: true }] };
    expect(layout(provided).placed.get("s")!.layer).toBe(1);
  });

  it("puts each kind in a framed cluster of its own, left to right, one box to a place", () => {
    const { clusters, width, height } = layout(g);
    expect(clusters.map((c) => [c.key, c.label, c.members.length])).toEqual([
      ["ui", "UI elements", 1],
      ["view", "Views", 3],
      ["viewmodel", "ViewModels", 1],
      ["service", "Services", 3],
    ]);
    const members = { ui: ["badge"], view: ["app", "list", "row"], viewmodel: ["AppVM"], service: ["AppVMImpl", "Store", "Backend"] };
    for (const c of clusters) {
      for (const id of members[c.key]) {
        const p = placed.get(id)!;
        expect(p.x).toBeGreaterThanOrEqual(c.x + CLUSTER_PAD);
        expect(p.x + p.w).toBeLessThanOrEqual(c.x + c.w - CLUSTER_PAD);
        expect(p.y).toBeGreaterThanOrEqual(c.y + CLUSTER_TITLE + CLUSTER_PAD);
        expect(p.y + p.h).toBeLessThanOrEqual(c.y + c.h - CLUSTER_PAD);
      }
      expect([c.y, c.h]).toEqual([0, height]);
    }
    for (let i = 1; i < clusters.length; i++) expect(clusters[i].x).toBeGreaterThan(clusters[i - 1].x + clusters[i - 1].w);
    expect(width).toBe(clusters[3].x + clusters[3].w);
    for (const p of placed.values()) {
      expect(p.y).toBe(CLUSTER_TITLE + CLUSTER_PAD + p.layer * LAYER_GAP);
      expect(p.h).toBe(NODE_HEIGHT);
      for (const q of placed.values()) if (p !== q && p.layer === q.layer) expect(p.x + p.w <= q.x || q.x + q.w <= p.x).toBe(true);
    }
  });
});

describe("a wide graph", () => {
  it("keeps the boxes of a layer apart, and orders children near their parent", () => {
    const nodes = [node("root", "view")];
    const edges: [string, string, EdgeKind][] = [];
    for (let i = 0; i < 12; i++) {
      nodes.push(node(`a${i}`, "view"), node(`b${i}`, "view"));
      edges.push(["root", `a${i}`, "renders"], [`a${i}`, `b${i}`, "renders"]);
    }
    const { placed, width, height } = layout(data(nodes, edges));
    const row = [...placed.values()].filter((p) => p.layer === 2).sort((p, q) => p.x - q.x);
    for (let i = 1; i < row.length; i++) expect(row[i].x).toBeGreaterThanOrEqual(row[i - 1].x + row[i - 1].w);
    for (let i = 0; i < 12; i++) expect(Math.abs(placed.get(`a${i}`)!.x - placed.get(`b${i}`)!.x)).toBeLessThan(width / 2);
    expect(height).toBe(CLUSTER_TITLE + CLUSTER_PAD * 2 + 2 * LAYER_GAP + NODE_HEIGHT);
  });
});

describe("the clusters", () => {
  it("puts a service that answers a ViewModel interface with the ViewModels, and an interface or a boundary with the services", () => {
    expect(clusterOf({ id: "s", kind: "service", name: "s", answers: ["XViewModel"] })).toBe(2);
    expect(clusterOf({ id: "s", kind: "service", name: "s", answers: [] })).toBe(3);
    expect(clusterOf({ id: "i", kind: "interface", name: "i" })).toBe(3);
    expect(clusterOf({ id: "b", kind: "boundary", name: "b" })).toBe(3);
  });

  it("keeps a cluster of one short box as wide as its title", () => {
    const [c] = layout(data([node("v", "view", "V")], [])).clusters;
    expect(c.w).toBe(clusterTitleWidth("Views", 1));
    expect(c.w).toBeGreaterThan(nodeWidth("V") + CLUSTER_PAD * 2);
  });

  it("leaves out a kind with no node", () => {
    expect(layout(data([node("v", "view"), node("s", "service")], [["v", "s", "uses"]])).clusters.map((c) => c.key)).toEqual([
      "view",
      "service",
    ]);
  });
});

describe("a layer wider than a screenful", () => {
  it("wraps onto further rows, apart from each other and from the next layer", () => {
    const nodes = [node("root", "view")];
    const edges: [string, string, EdgeKind][] = [];
    for (let i = 0; i < 120; i++) {
      nodes.push(node(`c${i}`, "view"), node(`g${i}`, "view"));
      edges.push(["root", `c${i}`, "renders"], [`c${i}`, `g${i}`, "renders"]);
    }
    const { placed, width, height } = layout(data(nodes, edges));
    expect(width).toBeLessThanOrEqual(MAX_ROW);
    const boxes = [...placed.values()];
    const wrapped = boxes.filter((p) => p.layer === 1);
    expect(new Set(wrapped.map((p) => p.y)).size).toBeGreaterThan(1);
    for (const p of boxes)
      for (const q of boxes) if (p !== q) expect(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y).toBe(true);
    expect(Math.min(...boxes.filter((p) => p.layer === 2).map((p) => p.y))).toBeGreaterThan(Math.max(...wrapped.map((p) => p.y)));
    expect(height).toBeGreaterThan(2 * LAYER_GAP + NODE_HEIGHT);
  });
});

describe("odd graphs", () => {
  it("lays out nothing", () => {
    expect(layout(data([], []))).toEqual({ placed: new Map(), clusters: [], width: 0, height: 0 });
  });

  it("ends on a cycle, and ignores an edge to a node that is not there", () => {
    const { placed } = layout(
      data(
        [node("a", "view"), node("b", "view"), node("c", "service")],
        [
          ["a", "b", "renders"],
          ["b", "a", "renders"],
          ["b", "ghost", "renders"],
          ["a", "c", "provides"],
        ],
      ),
    );
    expect(placed.get("a")!.layer).toBe(0);
    expect(placed.get("b")!.layer).toBe(1);
    expect(placed.get("c")!.layer).toBe(1);
  });

  it("starts at a node that only a cycle reaches, and pushes a node reached again below its deeper parent", () => {
    const g = data(
      [node("x", "view"), node("y", "view"), node("top", "view"), node("mid", "view"), node("low", "view"), node("end", "view")],
      [
        ["x", "y", "renders"],
        ["y", "x", "renders"],
        ["top", "mid", "renders"],
        ["mid", "low", "renders"],
        ["top", "low", "renders"],
        ["low", "end", "renders"],
        // Met first through "top" -> "low", then again from the deeper "mid".
        ["top", "end", "renders"],
      ],
    );
    const { placed } = layout(g);
    expect(placed.get("low")!.layer).toBe(2);
    expect(placed.get("end")!.layer).toBe(3);
    expect(placed.has("x")).toBe(true);
  });

  it("lays out a cycle that a node outside it enters from two sides, however large", () => {
    const nodes = [node("top", "view"), node("a", "view"), node("b", "view"), node("c", "view")];
    const { placed } = layout(
      data(nodes, [
        ["top", "a", "renders"],
        ["top", "c", "renders"],
        ["a", "b", "renders"],
        ["b", "c", "renders"],
        ["c", "a", "renders"],
      ]),
    );
    expect(["top", "a", "b", "c"].map((id) => placed.get(id)!.layer)).toEqual([0, 1, 2, 3]);
  });

  it("sizes a box from its name, within bounds", () => {
    expect(nodeWidth("a")).toBe(72);
    expect(nodeWidth("x".repeat(100))).toBe(220);
    expect(nodeWidth("SomeViewModelImpl")).toBeGreaterThan(72);
  });
});
