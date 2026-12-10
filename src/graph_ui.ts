/**
 * The graph page at /__graph: every view, element, ViewModel and service of the app as boxes, and the edges between
 * them (a view renders an element, uses its ViewModel, provides a service; a service implements an interface and
 * depends on others), on a canvas that pans and zooms. A click on a box lights its neighbourhood and lists what it
 * reads, writes and needs. Served by the Vite plugin in development, from the graph it builds out of its analysis
 * (`vite/graph.ts`); the layout is `graph_layout.ts`.
 */
import {
  appMembership,
  neighbourhood,
  packageRegions,
  reachable,
  roots,
  type EdgeKind,
  type GraphApp,
  type GraphData,
  type GraphEdge,
  type GraphNode,
  type GraphStory,
  type NodeKind,
  type ResolvedApp,
} from "./graph.ts";
import { mountDotGrid, type DotGrid } from "./graph_grid.ts";
import { CLUSTER_PAD, layout, layoutRegions, REGION_TITLE, type Layout, type Region } from "./graph_layout.ts";
import { STYLE } from "./graph_style.ts";
import { startTheme, type Theme } from "./graph_theme.ts";

export interface GraphConfig {
  /** Where the graph is fetched from. */
  data: string;
  /** The gallery's route, when there is one to go back to. */
  gallery: string | null;
  /** The apps the host names, each by the root view its tree hangs off. The graph marks each box with the apps that
   * reach it (a chip and "Used by"), and the scope picker and the buttons narrow it to an app's tree. The regions are
   * the packages, whatever the apps. */
  apps?: GraphApp[];
}

/** The part of Vite's HMR client the page listens on. */
export interface GraphHot {
  on(event: string, cb: () => void): void;
}

const SVG = "http://www.w3.org/2000/svg";
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 4;
/** Below this zoom the names are not legible, and are left out. */
const FAR = 0.4;
/** How many stories a box lists before the button that shows the rest. */
const STORIES_SHOWN = 5;
/** How long the camera takes to fly to a box. */
const FLIGHT_MS = 350;
/** A region title is drawn at least this fraction of its size on screen, up to LABEL_MAX times its size in the graph. */
const LABEL_FROM = 0.3;
const LABEL_MAX = 3;
// The page draws no `viewmodel` boxes: the served graph folds them into labelled edges (`collapseViewModels`).
const KINDS: NodeKind[] = ["view", "ui", "interface", "service", "boundary"];
const KIND_LABEL: Record<NodeKind, string> = {
  view: "Views",
  ui: "UI elements",
  viewmodel: "ViewModels",
  interface: "Interfaces",
  service: "Services",
  boundary: "Boundaries",
};
const OUT_LABEL: Record<EdgeKind, string> = {
  renders: "Renders",
  uses: "View model",
  provides: "Provides",
  implements: "Implements",
  depends: "Depends on",
  creates: "Creates",
};
const IN_LABEL: Record<EdgeKind, string> = {
  renders: "Rendered by",
  uses: "Used by",
  provides: "Provided by",
  implements: "Implemented by",
  depends: "Needed by",
  creates: "Created by",
};
/** The drawn groups of edges: a `uses` that writes and a `depends` that is lazy look their own way. */
/** How many app colours the stylesheet names; the n-th app beyond them starts over. */
const APP_COLOURS = 6;
const GROUPS = ["renders", "uses", "uses-write", "provides", "implements", "depends", "depends-late", "creates"] as const;
type Group = (typeof GROUPS)[number];
export const groupOf = (e: GraphEdge): Group =>
  e.kind === "uses" ? (e.written?.length ? "uses-write" : "uses") : e.kind === "depends" && e.mode ? "depends-late" : e.kind;

const SHORTCUTS: [string, string][] = [
  ["Wheel, pinch", "Zoom"],
  ["Drag, Shift + wheel, arrows", "Pan"],
  ["Click a box", "Show its neighbourhood and details"],
  ["Double-click a box", "Zoom to its neighbourhood"],
  ["1 or F", "Fit everything, or the selected neighbourhood"],
  ["0", "Zoom to 100%"],
  ["+ / -", "Zoom in or out"],
  ["/", "Search"],
  ["Esc", "Clear the search, then the selection"],
  ["?", "These shortcuts"],
];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  ...children: Node[]
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...children);
  return node;
}

/** The curve from one box to another: down from the bottom of the upper one to the top of the lower, or sideways
 * between boxes on one layer. */
export function edgePath(from: { x: number; y: number; w: number; h: number }, to: { x: number; y: number; w: number; h: number }): string {
  const fx = from.x + from.w / 2;
  const tx = to.x + to.w / 2;
  if (from.y === to.y) {
    const [sx, ex] = tx >= fx ? [from.x + from.w, to.x] : [from.x, to.x + to.w];
    const my = from.y + from.h / 2;
    const mx = (sx + ex) / 2;
    return `M${sx} ${my}C${mx} ${my} ${mx} ${my} ${ex} ${my}`;
  }
  const [sy, ey] = to.y > from.y ? [from.y + from.h, to.y] : [from.y, to.y + to.h];
  const my = (sy + ey) / 2;
  return `M${fx} ${sy}C${fx} ${my} ${tx} ${my} ${tx} ${ey}`;
}

/** Where the middle of an edge's curve is, which is where its label sits. */
export function edgeMiddle(from: { x: number; y: number; w: number; h: number }, to: { x: number; y: number; w: number; h: number }) {
  if (from.y === to.y) {
    const [sx, ex] = to.x + to.w / 2 >= from.x + from.w / 2 ? [from.x + from.w, to.x] : [from.x, to.x + to.w];
    return { x: (sx + ex) / 2, y: from.y + from.h / 2 };
  }
  const [sy, ey] = to.y > from.y ? [from.y + from.h, to.y] : [from.y, to.y + to.h];
  return { x: (from.x + from.w / 2 + to.x + to.w / 2) / 2, y: (sy + ey) / 2 };
}

export function startGraph(config: GraphConfig, hot: GraphHot | undefined = (import.meta as unknown as { hot?: GraphHot }).hot) {
  // First in the head, so a host's stylesheet (loaded before this runs, or after) wins a tie.
  if (!document.getElementById("earkeep-graph-style")) document.head.prepend(el("style", { id: "earkeep-graph-style" }, STYLE));
  const page = new GraphPage(config);
  void page.load(true);
  // The Vite plugin sends this when a source file changes.
  hot?.on("earkeep:graph", () => void page.load(false));
  return page;
}

export class GraphPage {
  config: GraphConfig;
  root = el("div", { class: "eg-graph" });
  viewport = el("div", { class: "eg-viewport", tabindex: "0" });
  canvas = svg("svg", { class: "eg-canvas" });
  world = svg("g", { class: "eg-world" });
  edgeLayer = svg("g", { class: "eg-edges" });
  labelLayer = svg("g", { class: "eg-edge-labels" });
  hotLayer = svg("g", { class: "eg-hot" });
  nodeLayer = svg("g", { class: "eg-nodes" });
  details = el("aside", { class: "eg-details" });
  zoomLabel = el("span", { class: "eg-zoom" });
  search = el("input", { type: "search", placeholder: "Search by name, tag or file", "aria-label": "Search" });
  count = el("span", { class: "eg-count" });
  scopeSelect = el("select", { "aria-label": "Scope" });
  kindBar = el("span", { class: "eg-kinds" });
  problems = el("span", { class: "eg-problems" });
  help: HTMLElement | null = null;
  regionLayer = svg("g", { class: "eg-regions" });
  theme: Theme;
  grid: DotGrid;
  /** The named apps that are views in the graph, and which of them reach each box (over the whole graph). */
  apps: ResolvedApp[] = [];
  appsOf = new Map<string, number[]>();
  /** The regions of the whole graph, one per package (see `packageRegions`). */
  regions: { key: string; label: string }[] = [];
  /** The region titles, drawn at a size the zoom keeps legible. */
  labels: { g: SVGGElement; x: number; y: number }[] = [];
  full: GraphData | null = null;
  data: GraphData = { dir: "", root: null, nodes: [], edges: [], errors: [] };
  lay: Layout & { regions?: Region[] } = { placed: new Map(), clusters: [], width: 0, height: 0 };
  cam = { x: 0, y: 0, k: 1 };
  scope = "";
  hidden = new Set<NodeKind>();
  selected: string | null = null;
  nodeEls = new Map<string, SVGGElement>();
  byId = new Map<string, GraphNode>();
  out = new Map<string, GraphEdge[]>();
  into = new Map<string, GraphEdge[]>();
  pointers = new Map<number, { x: number; y: number }>();
  moved = false;
  requests = 0;
  /** The box a press began on: a captured pointer reports the viewport as the target of its release. */
  pressed: string | null = null;

  constructor(config: GraphConfig) {
    this.config = config;
    const params = new URLSearchParams(location.search);
    this.scope = params.get("root") ?? "";
    this.search.value = params.get("q") ?? "";
    this.pendingSelect = params.get("select");
    this.canvas.append(
      svg(
        "defs",
        {},
        svg(
          "marker",
          {
            id: "eg-arrow",
            viewBox: "0 0 8 8",
            refX: 7,
            refY: 4,
            markerWidth: 12,
            markerHeight: 12,
            markerUnits: "userSpaceOnUse",
            orient: "auto",
          },
          svg("path", { d: "M0 0L8 4L0 8z", fill: "context-stroke" }),
        ),
      ),
      this.world,
    );
    this.world.append(this.regionLayer, this.edgeLayer, this.labelLayer, this.hotLayer, this.nodeLayer);
    this.viewport.append(this.canvas);
    this.theme = startTheme();
    const home = config.gallery ? el("a", { href: config.gallery, class: "eg-home" }, "Gallery") : "";
    const tools = el(
      "div",
      { class: "eg-toolbar" },
      home,
      el("strong", { class: "eg-title" }, "Graph"),
      this.scopeSelect,
      this.search,
      this.count,
      this.problems,
    );
    const button = (label: string, title: string, on: () => void) => {
      const b = el("button", { type: "button", title, "aria-label": title }, label);
      b.addEventListener("click", on);
      return b;
    };
    const zoomer = el(
      "span",
      { class: "eg-zoomer" },
      button("−", "Zoom out", () => this.zoomBy(1 / 1.4)),
      this.zoomLabel,
      button("+", "Zoom in", () => this.zoomBy(1.4)),
      button("Fit", "Zoom to fit", () => this.fit(null)),
      button("?", "Shortcuts", () => this.toggleHelp()),
    );
    this.root.append(tools, this.viewport, this.details, this.kindBar, zoomer);
    document.body.append(this.root);
    // The grid reads its colour from the page, so it is mounted once the page is in the document.
    this.grid = mountDotGrid(this.viewport, () => getComputedStyle(this.root).getPropertyValue("--eg-dot").trim());
    this.listen();
    this.applyCamera();
  }

  pendingSelect: string | null;
  /** The next write of the address adds a history entry (the selection changed). */
  pushNext = false;
  /** The camera's flight to a box, while there is one. */
  flight = 0;

  // Data.

  async load(first: boolean) {
    // Only the newest request counts: an older answer that lands last would put the graph back as it was.
    const mine = ++this.requests;
    const fail = (why: string) => {
      if (mine !== this.requests) return;
      this.viewport.querySelector(".eg-empty")?.remove();
      this.viewport.append(el("p", { class: "eg-empty" }, `The graph could not be loaded (${why}).`));
    };
    let loaded: GraphData;
    try {
      const res = await fetch(this.config.data);
      if (!res.ok) return fail(String(res.status));
      loaded = (await res.json()) as GraphData;
    } catch (e) {
      return fail((e as Error).message);
    }
    if (mine !== this.requests) return;
    this.viewport.querySelector(".eg-empty")?.remove();
    this.full = loaded;
    ({ apps: this.apps, of: this.appsOf } = appMembership(loaded, this.config.apps ?? []));
    this.problems.textContent = this.full.errors.length
      ? `${this.full.errors.length} build problem${this.full.errors.length > 1 ? "s" : ""}`
      : "";
    this.problems.title = this.full.errors.join("\n\n");
    this.fillScopes();
    this.setScope(this.scope, first, first ? this.pendingSelect : this.selected);
  }

  /** The scope select: everything, or what hangs off one of the views nothing renders. */
  fillScopes() {
    const full = this.full!;
    const options = [el("option", { value: "" }, `Everything (${full.nodes.length} nodes)`)];
    // Each app first, under its name.
    for (const app of this.apps) options.push(el("option", { value: app.id }, `${app.name} (${reachable(full, app.id).nodes.length})`));
    const starts = roots(full).filter((n) => !this.apps.some((a) => a.id === n.id));
    const asked = full.nodes.find((n) => n.kind === "view" && (n.id === this.scope || n.name === this.scope));
    if (asked && !starts.includes(asked) && !this.apps.some((a) => a.id === asked.id)) starts.push(asked);
    const sizes = starts.map((n) => ({ n, size: reachable(full, n.id).nodes.length }));
    for (const { n, size } of sizes.sort((a, b) => b.size - a.size)) options.push(el("option", { value: n.id }, `${n.name} (${size})`));
    this.scopeSelect.replaceChildren(...options);
  }

  /** The user picks another scope: the selection is gone, which is a step in the history. */
  changeScope(scope: string) {
    this.pushNext = this.selected !== null;
    this.setScope(scope, true, null);
  }

  /** `scope` is a node id or a class name; what is not a view in the graph means everything. */
  setScope(scope: string, fit: boolean, select: string | null) {
    this.stopFlight();
    const full = this.full!;
    const root = full.nodes.find((n) => n.kind === "view" && (n.id === scope || n.name === scope));
    this.scope = root?.id ?? "";
    this.scopeSelect.value = this.scope;
    this.data = root ? reachable(full, root.id) : full;
    this.byId = new Map(this.data.nodes.map((n) => [n.id, n]));
    this.out = new Map();
    this.into = new Map();
    for (const e of this.data.edges) {
      this.out.set(e.from, [...(this.out.get(e.from) ?? []), e]);
      this.into.set(e.to, [...(this.into.get(e.to) ?? []), e]);
    }
    this.regions = packageRegions(full, this.apps);
    this.lay = this.regions.length ? this.regionLayout() : layout(this.data);
    this.selected = select && this.byId.has(select) ? select : null;
    this.fillKinds();
    this.draw();
    if (fit) {
      if (this.selected) this.centre(this.selected);
      else this.fit(null);
    }
  }

  /** The key of the region a box sits in: the name of its package (empty for a box with none). */
  regionOf(id: string) {
    return this.byId.get(id)?.package ?? "";
  }

  regionLayout() {
    return layoutRegions(this.data, this.regions, (id) => this.regionOf(id));
  }

  /** The apps (above) and the kinds of box, as buttons: an app narrows the graph to its tree, a kind hides its boxes. */
  fillKinds() {
    const counts = new Map<NodeKind, number>();
    for (const n of this.data.nodes) counts.set(n.kind, (counts.get(n.kind) ?? 0) + 1);
    const apps = this.apps.map((app, i) => {
      const b = el(
        "button",
        { type: "button", class: `eg-appbtn eg-app-${i % APP_COLOURS}`, "aria-pressed": String(this.scope === app.id), "data-app": app.id },
        app.name,
      );
      b.addEventListener("click", () => this.changeScope(this.scope === app.id ? "" : app.id));
      return b;
    });
    this.kindBar.replaceChildren(
      ...apps,
      ...(apps.length ? [el("hr")] : []),
      ...KINDS.filter((k) => counts.has(k)).map((k) => {
        const b = el(
          "button",
          { type: "button", class: `eg-kind eg-${k}`, "aria-pressed": String(!this.hidden.has(k)) },
          `${KIND_LABEL[k]} ${counts.get(k)}`,
        );
        b.addEventListener("click", () => {
          if (this.hidden.has(k)) this.hidden.delete(k);
          else this.hidden.add(k);
          b.setAttribute("aria-pressed", String(!this.hidden.has(k)));
          this.drawEdges();
          this.paintClusters();
          this.paint();
        });
        return b;
      }),
    );
  }

  // Drawing.

  draw() {
    this.nodeEls.clear();
    this.drawRegions();
    const boxes: SVGGElement[] = [];
    for (const n of this.data.nodes) {
      const p = this.lay.placed.get(n.id)!;
      const box = svg(
        "g",
        { class: `eg-node eg-${n.kind}`, transform: `translate(${p.x} ${p.y})`, "data-id": n.id, "data-kind": n.kind },
        svg("rect", { width: p.w, height: p.h, rx: 6 }),
        svg("text", { x: 8, y: p.h / 2 + 4 }, document.createTextNode(n.name)),
        ...this.chips(n.id, p.w),
      );
      this.nodeEls.set(n.id, box);
      boxes.push(box);
    }
    this.nodeLayer.replaceChildren(...boxes);
    this.drawEdges();
    this.paint();
  }

  /** One small chip with its initial for each app that reaches the box, along its top edge. */
  chips(id: string, width: number) {
    const of = this.appsOf.get(id)!;
    return of.map((a, i) => {
      const app = this.apps[a];
      const x = width - 8 - 16 - i * 18;
      return svg(
        "g",
        { class: `eg-chip eg-app-${a % APP_COLOURS}`, transform: `translate(${x} -8)` },
        svg("title", {}, document.createTextNode(app.name)),
        svg("rect", { width: 16, height: 16 }),
        svg("text", { x: 8, y: 12 }, document.createTextNode(app.name[0].toUpperCase())),
      );
    });
  }

  /** The frame and the title of each region, the titles drawn by `applyCamera`. */
  drawRegions() {
    const regions = this.lay.regions ?? [];
    this.labels = [];
    this.regionLayer.replaceChildren(
      ...regions.flatMap((r) => {
        const count = [...this.lay.placed.keys()].filter((id) => this.regionOf(id) === r.key).length;
        const g = svg(
          "g",
          { class: "eg-region-label", "data-region": r.key },
          svg("text", { class: "eg-region-title", y: -32 }, document.createTextNode(r.label)),
          svg("text", { class: "eg-region-count", y: -4 }, document.createTextNode(`${count} ${count === 1 ? "node" : "nodes"}`)),
        );
        this.labels.push({ g, x: r.x, y: r.y });
        return [svg("rect", { class: "eg-region", x: r.x, y: r.y, width: r.w, height: r.h }), g];
      }),
      // Each kind's cluster, framed, with its title and count inside the top of the frame.
      ...this.lay.clusters.map((c) =>
        svg(
          "g",
          { class: "eg-cluster-group", "data-cluster": c.key },
          svg("rect", { class: "eg-cluster", "data-cluster": c.key, x: c.x, y: c.y, width: c.w, height: c.h, rx: 8 }),
          svg("text", { class: "eg-cluster-title", x: c.x + CLUSTER_PAD, y: c.y + 22 }),
        ),
      ),
    );
    this.paintClusters();
    this.setLabels();
  }

  /** The clusters with a box still shown, each titled with how many: hiding a kind empties its cluster, or thins it. */
  shownClusters() {
    return this.lay.clusters.filter((c) => c.members.some((id) => this.shown(id)));
  }

  paintClusters() {
    const groups = [...this.regionLayer.querySelectorAll<SVGGElement>(".eg-cluster-group")];
    this.lay.clusters.forEach((c, i) => {
      const count = c.members.filter((id) => this.shown(id)).length;
      groups[i].classList.toggle("eg-hidden", !count);
      groups[i].querySelector("text")!.textContent = `${c.label} · ${count}`;
    });
  }

  /** Titles keep to a legible size on screen: they grow as the graph is zoomed out, up to a limit. */
  setLabels() {
    const s = Math.min(LABEL_MAX, Math.max(1, LABEL_FROM / this.cam.k));
    for (const { g, x, y } of this.labels) g.setAttribute("transform", `translate(${x} ${y}) scale(${s})`);
  }

  shown(id: string) {
    return !this.hidden.has(this.byId.get(id)!.kind);
  }

  /** One path for every edge of a group: a few hundred boxes and thousands of edges stay light to move. */
  drawEdges() {
    const paths = new Map<Group, string[]>(GROUPS.map((g) => [g, []]));
    for (const e of this.data.edges)
      if (this.shown(e.from) && this.shown(e.to))
        paths.get(groupOf(e))!.push(edgePath(this.lay.placed.get(e.from)!, this.lay.placed.get(e.to)!));
    this.edgeLayer.replaceChildren(...GROUPS.map((g) => svg("path", { class: `eg-edge eg-e-${g}`, d: paths.get(g)!.join("") })));
    this.labelLayer.replaceChildren(
      ...this.data.edges.filter((e) => this.shown(e.from) && this.shown(e.to)).flatMap((e) => this.edgeLabel(e)),
    );
  }

  /** The name of the ViewModel interface an edge stands for, over the middle of the edge. */
  edgeLabel(e: GraphEdge): SVGTextElement[] {
    if (!e.label) return [];
    const { x, y } = edgeMiddle(this.lay.placed.get(e.from)!, this.lay.placed.get(e.to)!);
    return [svg("text", { class: "eg-edge-label", x, y: y + 4 }, document.createTextNode(e.label))];
  }

  /** Classes for the selection and the search, and the edges of the selected box drawn on top. */
  paint() {
    const near = this.selected ? neighbourhood(this.data, this.selected) : null;
    const query = this.search.value.trim().toLowerCase();
    const matches = new Set(query ? this.data.nodes.filter((n) => this.matches(n, query)).map((n) => n.id) : []);
    for (const [id, box] of this.nodeEls) {
      const cls = box.classList;
      cls.toggle("eg-hidden", !this.shown(id));
      cls.toggle("eg-selected", id === this.selected);
      cls.toggle("eg-near", !!near?.has(id) && id !== this.selected);
      cls.toggle("eg-match", matches.has(id));
      cls.toggle("eg-dim", (!!near && !near.has(id)) || (!!query && !matches.has(id)));
    }
    this.edgeLayer.classList.toggle("eg-faded", !!near);
    this.labelLayer.classList.toggle("eg-faded", !!near);
    const hot = near
      ? this.data.edges.filter((e) => (e.from === this.selected || e.to === this.selected) && this.shown(e.from) && this.shown(e.to))
      : [];
    this.hotLayer.replaceChildren(
      ...hot.flatMap((e) => [
        svg("path", {
          class: `eg-edge eg-hot-edge eg-e-${groupOf(e)}`,
          d: edgePath(this.lay.placed.get(e.from)!, this.lay.placed.get(e.to)!),
        }),
        ...this.edgeLabel(e),
      ]),
    );
    this.count.textContent = query
      ? `${matches.size} match${matches.size === 1 ? "" : "es"}`
      : `${this.data.nodes.length} nodes, ${this.data.edges.length} edges`;
    this.root.classList.toggle("eg-has-details", !!this.selected);
    this.showDetails();
    this.syncUrl();
  }

  matches(n: GraphNode, query: string) {
    return [n.name, n.tag ?? "", n.file ?? ""].some((s) => s.toLowerCase().includes(query));
  }

  syncUrl() {
    const params = new URLSearchParams(location.search);
    for (const [k, v] of [
      ["root", this.scope],
      ["select", this.selected ?? ""],
      ["q", this.search.value.trim()],
    ]) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    const q = params.toString();
    const push = this.pushNext;
    this.pushNext = false;
    try {
      history[push ? "pushState" : "replaceState"](null, "", location.pathname + (q ? `?${q}` : ""));
    } catch {
      // Safari refuses a hundred changes of the address in half a minute: the address then lags the page.
    }
  }

  // The details of the selected box.

  showDetails() {
    const n = this.selected ? this.byId.get(this.selected) : null;
    if (!n) {
      this.details.replaceChildren();
      return;
    }
    const head = el("header", {}, el("span", { class: `eg-badge eg-${n.kind}` }, n.kind), el("h2", {}, n.name));
    const parts: Node[] = [head];
    if (this.apps.length) parts.push(this.usedBy(n.id));
    if (n.tag) parts.push(el("p", { class: "eg-meta" }, `<${n.tag}>`));
    if (n.file) {
      const where = n.line ? `${n.file}:${n.line}` : n.file;
      parts.push(
        el("p", { class: "eg-meta" }, el("a", { href: `vscode://file/${this.data.dir}/${where}`, title: "Open in the editor" }, where)),
      );
    }
    if (n.entry) parts.push(el("p", { class: "eg-meta eg-entry" }, `Entry: put in the page by ${n.entry}`));
    if (this.data.storiesKnown && (n.kind === "view" || n.kind === "ui")) parts.push(this.stories(n));
    if (n.escaped) parts.push(el("p", { class: "eg-note" }, `Its use of the view model could not be followed: ${n.escaped}`));
    const props = Object.entries(n.props ?? {});
    if (props.length)
      parts.push(
        this.section(
          "Props",
          props.map(([k, v]) => el("li", {}, el("code", {}, k), ` ${v}`)),
        ),
      );
    if (n.answers) parts.push(el("p", { class: "eg-meta eg-answers" }, `Implements: ${n.answers.join(", ")}`));
    if (n.members) parts.push(this.members(n));
    for (const kind of Object.keys(OUT_LABEL) as EdgeKind[]) {
      const out = (this.out.get(n.id) ?? []).filter((e) => e.kind === kind);
      if (out.length)
        parts.push(
          this.section(
            OUT_LABEL[kind],
            out.map((e) =>
              this.link(
                e.to,
                [e.label, this.usage(e), e.provided ? "provides it" : "", e.mode ? `(${e.mode})` : ""].filter(Boolean).join(" · "),
              ),
            ),
          ),
        );
      const into = (this.into.get(n.id) ?? []).filter((e) => e.kind === kind);
      if (into.length)
        parts.push(
          this.section(
            IN_LABEL[kind],
            into.map((e) =>
              this.link(
                e.from,
                [e.label ? `as ${e.label}` : "", this.usage(e), e.provided ? "provided by it" : ""].filter(Boolean).join(" · "),
              ),
            ),
          ),
        );
    }
    this.details.replaceChildren(...parts);
  }

  /** The stories that draw a box, each a link that opens it in the gallery, or a note that there is none. The first few
   * show; a button lists the rest. */
  stories(n: GraphNode) {
    const list = n.stories ?? [];
    if (!list.length) return el("p", { class: "eg-meta eg-stories eg-no-story" }, "Stories: none");
    const link = (s: GraphStory) => el("a", { href: s.url, title: "Open the story in the gallery" }, `${s.title} / ${s.name}`);
    const p = el("p", { class: "eg-meta eg-stories" }, "Stories:", ...list.slice(0, STORIES_SHOWN).map(link));
    if (list.length > STORIES_SHOWN) {
      const more = el("button", { type: "button" }, `${list.length - STORIES_SHOWN} more`);
      more.addEventListener("click", () => more.replaceWith(...list.slice(STORIES_SHOWN).map(link)));
      p.append(more);
    }
    return p;
  }

  /** The apps that reach a box, as `Used by: Desktop, Server`. */
  usedBy(id: string) {
    const of = this.appsOf.get(id)!;
    const pills = of.map((a) => el("span", { class: `eg-app-pill eg-app-${a % APP_COLOURS}` }, this.apps[a].name));
    return el("p", { class: "eg-meta eg-used" }, "Used by:", ...(pills.length ? pills : ["no app"]));
  }

  /** What a view does to its view model, on the edge: `reads a, b · writes c · calls d`. */
  usage(e: GraphEdge) {
    return [
      ["reads", e.read],
      ["writes", e.written],
      ["calls", e.called],
      ["passes", e.passed],
    ]
      .filter(([, list]) => list?.length)
      .map(([what, list]) => `${what} ${(list as string[]).join(", ")}`)
      .join(" · ");
  }

  section(title: string, items: Node[]) {
    return el("section", {}, el("h3", {}, title), el("ul", {}, ...items));
  }

  link(id: string, note = "") {
    const n = this.byId.get(id)!;
    const b = el("button", { type: "button", class: `eg-link eg-${n.kind}`, "data-id": id }, n.name);
    b.addEventListener("click", () => this.select(id, true));
    return el("li", {}, b, note ? el("small", {}, ` ${note}`) : "");
  }

  /** The members of a view model, each marked R (read), W (written), C (called) or ? (handed to code that could not be read). */
  members(n: GraphNode) {
    const names = (ids: string[]) => ids.map((id) => this.byId.get(id)?.name ?? id).join(", ");
    const rows = n.members!.map((m) => {
      const marks = [
        ["R", "read", m.readBy],
        ["W", "written", m.writtenBy],
        ["C", "called", m.calledBy],
        ["?", "handed on", m.passedBy],
      ]
        .filter(([, , by]) => by.length)
        .map(([mark, what, by]) =>
          el(
            "abbr",
            { class: `eg-mark eg-mark-${mark === "?" ? "p" : mark}`, title: `${what} by ${names(by as string[])}` },
            mark as string,
          ),
        );
      return el(
        "li",
        {},
        el("code", {}, m.name),
        m.readonly ? el("small", {}, " readonly") : "",
        el("span", { class: "eg-marks" }, ...marks),
      );
    });
    return this.section("Members", rows);
  }

  // Selection and the camera.

  select(id: string | null, center = false) {
    // A change of the selection is a step in the history (Back and Forward walk the boxes lit); the rest of what the
    // address holds is rewritten in place.
    if (id !== this.selected) this.pushNext = true;
    this.selected = id;
    this.paint();
    if (id && center) this.centre(id);
  }

  size() {
    const r = this.viewport.getBoundingClientRect();
    return { w: r.width, h: r.height };
  }

  applyCamera() {
    const { x, y, k } = this.cam;
    this.world.setAttribute("transform", `translate(${x} ${y}) scale(${k})`);
    this.canvas.classList.toggle("eg-far", k < FAR);
    this.zoomLabel.textContent = `${Math.round(k * 100)}%`;
    this.setLabels();
    this.grid.draw({ x, y, scale: k });
  }

  /** Zoom to `k` keeping the world point under (px, py), in viewport pixels, where it is. */
  zoomAt(k: number, px: number, py: number) {
    this.stopFlight();
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
    const ratio = next / this.cam.k;
    this.cam = { x: px - (px - this.cam.x) * ratio, y: py - (py - this.cam.y) * ratio, k: next };
    this.applyCamera();
  }

  zoomBy(factor: number) {
    const { w, h } = this.size();
    this.zoomAt(this.cam.k * factor, w / 2, h / 2);
  }

  /** Show the given boxes (all of the shown ones when null) with a margin. */
  fit(ids: Set<string> | null) {
    this.stopFlight();
    const boxes = [...this.lay.placed.values()].filter((p) => (!ids || ids.has(p.id)) && this.shown(p.id));
    if (!boxes.length) return;
    // Everything includes the regions' and the clusters' frames, and the titles above the regions.
    const frames = ids
      ? []
      : [
          ...(this.lay.regions ?? []).map((r) => ({ x: r.x, y: r.y - REGION_TITLE, w: r.w, h: r.h + REGION_TITLE })),
          ...this.shownClusters(),
        ];
    const all = [...boxes, ...frames];
    const left = Math.min(...all.map((p) => p.x));
    const top = Math.min(...all.map((p) => p.y));
    const width = Math.max(...all.map((p) => p.x + p.w)) - left;
    const height = Math.max(...all.map((p) => p.y + p.h)) - top;
    const { w, h } = this.size();
    const margin = 48;
    // The bar floats over the top of the canvas: what is fitted starts below it.
    const bar = 96;
    const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((w - margin * 2) / width, (h - bar - margin) / height, 1.2)));
    this.cam = { k, x: (w - width * k) / 2 - left * k, y: bar + (h - bar - margin - height * k) / 2 - top * k };
    this.applyCamera();
  }

  /** The camera that has one box in the middle at a zoom its name can be read at. */
  centred(id: string) {
    const p = this.lay.placed.get(id)!;
    const { w, h } = this.size();
    const k = Math.max(this.cam.k, 0.8);
    return { k, x: w / 2 - (p.x + p.w / 2) * k, y: h / 2 - (p.y + p.h / 2) * k };
  }

  /** Bring one box to the middle at a zoom its name can be read at. */
  centre(id: string) {
    this.stopFlight();
    this.cam = this.centred(id);
    this.applyCamera();
  }

  /** Fly the camera to a box (a smooth pan and zoom, eased); a touch of the canvas or a key stops it where it is. Without
   * motion (the system asks for less) the camera is there at once. */
  flyTo(id: string) {
    this.stopFlight();
    const to = this.centred(id);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.cam = to;
      this.applyCamera();
      return;
    }
    const from = { ...this.cam };
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / FLIGHT_MS);
      const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      this.cam = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: from.k + (to.k - from.k) * e };
      this.applyCamera();
      this.flight = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.flight = requestAnimationFrame(step);
  }

  stopFlight() {
    cancelAnimationFrame(this.flight);
    this.flight = 0;
  }

  /** Back or Forward: the entry's search and selection come back, and the camera flies to the box. */
  onPop = () => {
    const params = new URLSearchParams(location.search);
    this.search.value = params.get("q") ?? "";
    const root = params.get("root") ?? "";
    const select = params.get("select");
    if (!this.full) return;
    const rooted = this.full.nodes.find((n) => n.kind === "view" && (n.id === root || n.name === root))?.id ?? "";
    if (rooted !== this.scope) {
      this.setScope(root, false, select);
      // A different graph is laid out: with no box to fly to, the camera shows all of it.
      if (!this.selected) this.fit(null);
    } else {
      this.selected = select && this.byId.has(select) ? select : null;
      this.paint();
    }
    if (this.selected) this.flyTo(this.selected);
  };

  toggleHelp(open = !this.help) {
    this.help?.remove();
    this.help = null;
    if (!open) return;
    const rows = SHORTCUTS.map(([keys, what]) => el("tr", {}, el("td", {}, el("kbd", {}, keys)), el("td", {}, what)));
    this.help = el("div", { class: "eg-help" }, el("div", {}, el("h2", {}, "Graph shortcuts"), el("table", {}, ...rows)));
    this.help.addEventListener("click", () => this.toggleHelp(false));
    this.root.append(this.help);
  }

  // Input.

  listen() {
    const view = this.viewport;
    view.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.stopFlight();
        const r = view.getBoundingClientRect();
        if (e.shiftKey) {
          this.cam.x -= e.deltaX || e.deltaY;
          this.applyCamera();
        } else this.zoomAt(this.cam.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false },
    );
    view.addEventListener("pointerdown", (e) => {
      this.stopFlight();
      if (e.button !== 0) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) {
        this.moved = false;
        this.pressed = (e.target as Element).closest(".eg-node")?.getAttribute("data-id") ?? null;
      }
      // So a drag that leaves the window goes on; a pointer the browser no longer holds (a lifted finger) cannot be captured.
      try {
        view.setPointerCapture(e.pointerId);
      } catch {
        // Nothing to capture.
      }
    });
    view.addEventListener("pointermove", (e) => {
      const last = this.pointers.get(e.pointerId);
      if (!last) return;
      const now = { x: e.clientX, y: e.clientY };
      if (this.pointers.size === 1) {
        if (!this.moved && Math.hypot(now.x - last.x, now.y - last.y) < 3) return;
        this.moved = true;
        this.cam.x += now.x - last.x;
        this.cam.y += now.y - last.y;
        this.applyCamera();
      } else {
        // A pinch: the two fingers' distance zooms, their middle pans.
        const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)![1];
        const before = Math.hypot(last.x - other.x, last.y - other.y);
        const after = Math.hypot(now.x - other.x, now.y - other.y);
        const r = view.getBoundingClientRect();
        this.moved = true;
        this.cam.x += (now.x - last.x) / 2;
        this.cam.y += (now.y - last.y) / 2;
        if (before > 0) this.zoomAt(this.cam.k * (after / before), (now.x + other.x) / 2 - r.left, (now.y + other.y) / 2 - r.top);
      }
      this.pointers.set(e.pointerId, now);
    });
    const end = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      if (e.type === "pointerup" && !this.moved && this.pointers.size === 0) this.select(this.pressed);
    };
    view.addEventListener("pointerup", end);
    view.addEventListener("pointercancel", end);
    // The press the double-click ends began on a box (a captured pointer reports the viewport as the target).
    view.addEventListener("dblclick", () => {
      if (!this.pressed) return;
      this.select(this.pressed);
      this.fit(neighbourhood(this.data, this.pressed));
    });
    this.search.addEventListener("input", () => this.paint());
    this.search.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const query = this.search.value.trim().toLowerCase();
      const first = this.data.nodes.find((n) => this.matches(n, query) && this.shown(n.id));
      if (query && first) this.select(first.id, true);
    });
    this.scopeSelect.addEventListener("change", () => this.changeScope(this.scopeSelect.value));
    addEventListener("keydown", this.keys);
    addEventListener("popstate", this.onPop);
  }

  onKey(e: KeyboardEvent) {
    this.stopFlight();
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const typing = e.target === this.search || e.target === this.scopeSelect;
    if (e.key === "Escape") {
      if (this.help) this.toggleHelp(false);
      else if (this.search.value) {
        this.search.value = "";
        this.paint();
      } else this.select(null);
      if (typing) (e.target as HTMLElement).blur();
      return;
    }
    if (typing) return;
    const step = e.shiftKey ? 200 : 50;
    const keys: Record<string, () => void> = {
      "+": () => this.zoomBy(1.4),
      "=": () => this.zoomBy(1.4),
      "-": () => this.zoomBy(1 / 1.4),
      "0": () => {
        const { w, h } = this.size();
        this.zoomAt(1, w / 2, h / 2);
      },
      "1": () => this.fit(null),
      f: () => this.fit(this.selected ? neighbourhood(this.data, this.selected) : null),
      "/": () => this.search.focus(),
      "?": () => this.toggleHelp(),
      ArrowLeft: () => ((this.cam.x += step), this.applyCamera()),
      ArrowRight: () => ((this.cam.x -= step), this.applyCamera()),
      ArrowUp: () => ((this.cam.y += step), this.applyCamera()),
      ArrowDown: () => ((this.cam.y -= step), this.applyCamera()),
    };
    const action = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!action) return;
    e.preventDefault();
    action();
  }

  /** Bound once, so dispose can take it off the window. */
  keys = (e: KeyboardEvent) => this.onKey(e);

  dispose() {
    removeEventListener("keydown", this.keys);
    removeEventListener("popstate", this.onPop);
    this.stopFlight();
    this.grid.dispose();
    this.theme.dispose();
    this.root.remove();
  }
}
