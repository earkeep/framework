/**
 * A layered layout of the graph (`graph.ts`), without a dependency: every node sits on the layer of the longest path
 * that reaches it (a view under the view that renders it, a service under whatever provides or takes it, a ViewModel on
 * the layer of its view), views and elements in a band on the left and everything else in a band on the right, and the
 * order within a layer follows the average place of the nodes it connects to.
 */
import type { GraphData } from "./graph.ts";

export interface Placed {
  id: string;
  layer: number;
  /** The top-left corner and the size, in graph units. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Layout {
  placed: Map<string, Placed>;
  width: number;
  height: number;
}

export const NODE_HEIGHT = 28;
export const LAYER_GAP = 72;
const NODE_GAP = 16;
/** The widest a band's row grows before it wraps, and the distance between wrapped rows. */
export const MAX_ROW = 2400;
const ROW_PITCH = NODE_HEIGHT + 12;
const BAND_GAP = 96;
const SWEEPS = 4;

/** The width of a node's box, from its name. */
export const nodeWidth = (name: string) => Math.min(220, Math.max(72, Math.round(name.length * 6.6 + 24)));

export function layout(data: GraphData): Layout {
  const ids = new Set(data.nodes.map((n) => n.id));
  // The edges as the layering sees them: downwards, with how many layers each steps. A ViewModel the view uses
  // without providing it stays on the view's layer; one it provides hangs under it; an implementation hangs under the
  // interface it answers.
  const down = new Map<string, { to: string; step: number }[]>();
  const link = new Map<string, Set<string>>();
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => map.set(key, [...(map.get(key) ?? []), value]);
  for (const e of data.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    const [from, to] = e.kind === "implements" ? [e.to, e.from] : [e.from, e.to];
    push(down, from, { to, step: e.kind === "uses" && !e.provided ? 0 : 1 });
    for (const [a, b] of [
      [e.from, e.to],
      [e.to, e.from],
    ])
      link.set(a, (link.get(a) ?? new Set()).add(b));
  }

  // Longest path from the top. A walk finds the order the nodes were met in and drops the edge that closes a cycle;
  // what is left is acyclic, and the reverse of the order the walk finished in is a topological order of it.
  const layer = new Map<string, number>();
  const state = new Map<string, 1 | 2>();
  const order: string[] = [];
  const finished: string[] = [];
  const kept = new Map<string, { to: string; step: number }[]>();
  const hasParent = new Set([...down.values()].flatMap((list) => list.map((d) => d.to)));
  const visit = (id: string) => {
    state.set(id, 1);
    order.push(id);
    for (const edge of down.get(id) ?? []) {
      if (state.get(edge.to) === 1) continue;
      push(kept, id, edge);
      if (!state.has(edge.to)) visit(edge.to);
    }
    state.set(id, 2);
    finished.push(id);
  };
  const nodes = data.nodes;
  for (const n of nodes) if (!hasParent.has(n.id) && !state.has(n.id)) visit(n.id);
  for (const n of nodes) if (!state.has(n.id)) visit(n.id);
  for (const id of finished.reverse()) {
    const at = layer.get(id) ?? 0;
    layer.set(id, at);
    for (const { to, step } of kept.get(id) ?? []) layer.set(to, Math.max(layer.get(to) ?? 0, at + step));
  }

  const band = (id: string) => (kindOf.get(id) === "view" || kindOf.get(id) === "ui" ? 0 : 1);
  const kindOf = new Map(nodes.map((n) => [n.id, n.kind]));
  const width = new Map(nodes.map((n) => [n.id, nodeWidth(n.name)]));
  const depth = Math.max(0, ...layer.values());
  // Each (band, layer) cell, in the order the walk met the nodes.
  const cells: string[][][] = [0, 1].map(() => Array.from({ length: depth + 1 }, () => []));
  for (const id of order) cells[band(id)][layer.get(id)!].push(id);

  const x = new Map<string, number>();
  const pack = () => {
    for (const b of [0, 1]) {
      for (const row of cells[b]) {
        let edge = -Infinity;
        for (const id of row) {
          const at = Math.max(x.get(id) ?? 0, edge);
          x.set(id, at);
          edge = at + width.get(id)! + NODE_GAP;
        }
      }
    }
  };
  // Each band starts at its own left edge, the right band after the left one.
  const align = () => {
    let left = 0;
    for (const b of [0, 1]) {
      const members = cells[b].flat();
      const least = Math.min(...members.map((id) => x.get(id)!));
      const right = Math.max(...members.map((id) => x.get(id)! + width.get(id)!));
      for (const id of members) x.set(id, x.get(id)! - least + left);
      if (members.length) left += right - least + BAND_GAP;
    }
  };
  pack();
  const rowOf = new Map<string, number>();
  const rowCount = [0, 1].map(() => Array<number>(depth + 1).fill(1));
  /** Sort one cell by where the nodes it connects to are, and set it down there. A cell wider than a screenful of
   * boxes wraps onto further rows, so a big app is not one thin strip. */
  const place = (b: number, l: number) => {
    const row = cells[b][l];
    const centre = (id: string) => {
      const near = [...(link.get(id) ?? [])].filter((o) => layer.get(o) !== l && x.has(o));
      if (!near.length) return x.get(id)! + width.get(id)! / 2;
      return near.reduce((sum, o) => sum + x.get(o)! + width.get(o)! / 2, 0) / near.length;
    };
    const key = new Map(row.map((id) => [id, centre(id)]));
    row.sort((p, q) => key.get(p)! - key.get(q)!);
    const total = row.reduce((sum, id) => sum + width.get(id)! + NODE_GAP, -NODE_GAP);
    let edge = -Infinity;
    let used = 0;
    let r = 0;
    for (const id of row) {
      if (total > MAX_ROW) {
        if (used && used + width.get(id)! > MAX_ROW) (r++, (used = 0));
        x.set(id, used);
        used += width.get(id)! + NODE_GAP;
      } else {
        const at = Math.max(key.get(id)! - width.get(id)! / 2, edge);
        x.set(id, at);
        edge = at + width.get(id)! + NODE_GAP;
      }
      rowOf.set(id, r);
    }
    rowCount[b][l] = r + 1;
  };
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    // Down, then up: a row follows the rows it connects to, then sorts by where they are.
    const layers = [...Array(depth + 1).keys()];
    for (const l of sweep % 2 ? layers.reverse() : layers) for (const b of [0, 1]) place(b, l);
  }
  const rows = rowCount[0].map((n, l) => Math.max(n, rowCount[1][l]));
  align();

  const top = [0];
  for (let l = 0; l < depth; l++) top.push(top[l] + LAYER_GAP + (rows[l] - 1) * ROW_PITCH);
  const placed = new Map<string, Placed>();
  for (const n of nodes) {
    const l = layer.get(n.id)!;
    placed.set(n.id, {
      id: n.id,
      layer: l,
      x: x.get(n.id)!,
      y: top[l] + rowOf.get(n.id)! * ROW_PITCH,
      w: width.get(n.id)!,
      h: NODE_HEIGHT,
    });
  }
  const all = [...placed.values()];
  return {
    placed,
    width: Math.max(0, ...all.map((p) => p.x + p.w)),
    height: all.length ? top[depth] + (rows[depth] - 1) * ROW_PITCH + NODE_HEIGHT : 0,
  };
}

/** A named group of nodes laid out as one block (an app's region), with the frame drawn around it. */
export interface Region {
  key: string;
  label: string;
  /** The frame, in graph units. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RegionLayout extends Layout {
  regions: Region[];
}

export const REGION_PAD = 32;
export const REGION_GAP = 160;
/** The room above a region's frame for its title, and the space between one region and the next. */
export const REGION_TITLE = 96;

/** Each group laid out on its own (`layout`, over the edges inside it) and the blocks stacked in the order given, each
 * under a row for its title (a graph this size is far wider than tall, so side by side would be a thin strip). An edge
 * between two groups is drawn between their places like any other. A group with no node in `data` leaves no region. */
export function layoutRegions(data: GraphData, groups: { key: string; label: string }[], groupOf: (id: string) => string): RegionLayout {
  const placed = new Map<string, Placed>();
  const regions: Region[] = [];
  let top = 0;
  let width = 0;
  for (const g of groups) {
    const nodes = data.nodes.filter((n) => groupOf(n.id) === g.key);
    if (!nodes.length) continue;
    const ids = new Set(nodes.map((n) => n.id));
    const inner = layout({ ...data, nodes, edges: data.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) });
    const dx = REGION_PAD;
    const dy = top + REGION_TITLE + REGION_PAD;
    for (const p of inner.placed.values()) placed.set(p.id, { ...p, x: p.x + dx, y: p.y + dy });
    const w = inner.width + REGION_PAD * 2;
    const h = inner.height + REGION_PAD * 2;
    regions.push({ key: g.key, label: g.label, x: 0, y: top + REGION_TITLE, w, h });
    top += REGION_TITLE + h + REGION_GAP;
    width = Math.max(width, w);
  }
  return { placed, regions, width, height: Math.max(0, top - REGION_GAP) };
}
