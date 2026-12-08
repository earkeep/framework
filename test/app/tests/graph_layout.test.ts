import { describe, it, expect } from "vitest";
import type { EdgeKind, GraphData, GraphNode, NodeKind } from "../../../src/graph.ts";
import { layout, nodeWidth, LAYER_GAP, MAX_ROW, NODE_HEIGHT } from "../../../src/graph_layout.ts";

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

  it("puts views in a band on the left and services in a band on the right, one box to a place", () => {
    const views = ["app", "list", "row", "badge"].map((id) => placed.get(id)!);
    const rest = ["AppVM", "AppVMImpl", "Store", "Backend"].map((id) => placed.get(id)!);
    const rightOfViews = Math.max(...views.map((p) => p.x + p.w));
    expect(Math.min(...rest.map((p) => p.x))).toBeGreaterThan(rightOfViews);
    for (const p of placed.values()) {
      expect(p.y).toBe(p.layer * LAYER_GAP);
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
    expect(height).toBe(2 * LAYER_GAP + NODE_HEIGHT);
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
    expect(layout(data([], []))).toEqual({ placed: new Map(), width: 0, height: 0 });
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
