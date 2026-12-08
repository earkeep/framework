/**
 * The graph page at /__graph: every view, element, ViewModel and service of the app as boxes, and the edges between
 * them (a view renders an element, uses its ViewModel, provides a service; a service implements an interface and
 * depends on others), on a canvas that pans and zooms. A click on a box lights its neighbourhood and lists what it
 * reads, writes and needs. Served by the Vite plugin in development, from the graph it builds out of its analysis
 * (`vite/graph.ts`); the layout is `graph_layout.ts`.
 */
import { neighbourhood, reachable, roots, type EdgeKind, type GraphData, type GraphEdge, type GraphNode, type NodeKind } from "./graph.ts";
import { layout, type Layout } from "./graph_layout.ts";

export interface GraphConfig {
  /** Where the graph is fetched from. */
  data: string;
  /** The gallery's route, when there is one to go back to. */
  gallery: string | null;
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
const KINDS: NodeKind[] = ["view", "ui", "viewmodel", "interface", "service", "boundary"];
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
};
const IN_LABEL: Record<EdgeKind, string> = {
  renders: "Rendered by",
  uses: "Used by",
  provides: "Provided by",
  implements: "Implemented by",
  depends: "Needed by",
};
/** The drawn groups of edges: a `uses` that writes and a `depends` that is lazy look their own way. */
const GROUPS = ["renders", "uses", "uses-write", "provides", "implements", "depends", "depends-late"] as const;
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

export function startGraph(config: GraphConfig, hot: GraphHot | undefined = (import.meta as unknown as { hot?: GraphHot }).hot) {
  if (!document.getElementById("earkeep-graph-style")) document.head.append(el("style", { id: "earkeep-graph-style" }, STYLE));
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
  full: GraphData | null = null;
  data: GraphData = { dir: "", root: null, nodes: [], edges: [], errors: [] };
  lay: Layout = { placed: new Map(), width: 0, height: 0 };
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
    this.world.append(this.edgeLayer, this.hotLayer, this.nodeLayer);
    this.viewport.append(this.canvas);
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
    tools.append(
      el(
        "span",
        { class: "eg-zoomer" },
        button("−", "Zoom out", () => this.zoomBy(1 / 1.4)),
        this.zoomLabel,
        button("+", "Zoom in", () => this.zoomBy(1.4)),
        button("Fit", "Zoom to fit", () => this.fit(null)),
        button("?", "Shortcuts", () => this.toggleHelp()),
      ),
    );
    this.root.append(tools, this.viewport, this.details, this.kindBar);
    document.body.append(this.root);
    this.listen();
    this.applyCamera();
  }

  pendingSelect: string | null;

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
    const starts = roots(full);
    const asked = full.nodes.find((n) => n.kind === "view" && (n.id === this.scope || n.name === this.scope));
    if (asked && !starts.includes(asked)) starts.push(asked);
    const sizes = starts.map((n) => ({ n, size: reachable(full, n.id).nodes.length }));
    for (const { n, size } of sizes.sort((a, b) => b.size - a.size)) options.push(el("option", { value: n.id }, `${n.name} (${size})`));
    this.scopeSelect.replaceChildren(...options);
  }

  /** `scope` is a node id or a class name; what is not a view in the graph means everything. */
  setScope(scope: string, fit: boolean, select: string | null) {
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
    this.lay = layout(this.data);
    this.selected = select && this.byId.has(select) ? select : null;
    this.fillKinds();
    this.draw();
    if (fit) {
      if (this.selected) this.centre(this.selected);
      else this.fit(null);
    }
  }

  fillKinds() {
    const counts = new Map<NodeKind, number>();
    for (const n of this.data.nodes) counts.set(n.kind, (counts.get(n.kind) ?? 0) + 1);
    this.kindBar.replaceChildren(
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
          this.paint();
        });
        return b;
      }),
    );
  }

  // Drawing.

  draw() {
    this.nodeEls.clear();
    const boxes: SVGGElement[] = [];
    for (const n of this.data.nodes) {
      const p = this.lay.placed.get(n.id)!;
      const box = svg(
        "g",
        { class: `eg-node eg-${n.kind}`, transform: `translate(${p.x} ${p.y})`, "data-id": n.id, "data-kind": n.kind },
        svg("rect", { width: p.w, height: p.h, rx: 6 }),
        svg("text", { x: 8, y: p.h / 2 + 4 }, document.createTextNode(n.name)),
      );
      this.nodeEls.set(n.id, box);
      boxes.push(box);
    }
    this.nodeLayer.replaceChildren(...boxes);
    this.drawEdges();
    this.paint();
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
    this.hotLayer.replaceChildren(
      ...(near
        ? this.data.edges
            .filter((e) => (e.from === this.selected || e.to === this.selected) && this.shown(e.from) && this.shown(e.to))
            .map((e) =>
              svg("path", {
                class: `eg-edge eg-hot-edge eg-e-${groupOf(e)}`,
                d: edgePath(this.lay.placed.get(e.from)!, this.lay.placed.get(e.to)!),
              }),
            )
        : []),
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
    try {
      history.replaceState(null, "", location.pathname + (q ? `?${q}` : ""));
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
    if (n.tag) parts.push(el("p", { class: "eg-meta" }, `<${n.tag}>`));
    if (n.file) {
      const where = n.line ? `${n.file}:${n.line}` : n.file;
      parts.push(
        el("p", { class: "eg-meta" }, el("a", { href: `vscode://file/${this.data.dir}/${where}`, title: "Open in the editor" }, where)),
      );
    }
    if (n.escaped) parts.push(el("p", { class: "eg-note" }, `Its use of the view model could not be followed: ${n.escaped}`));
    const props = Object.entries(n.props ?? {});
    if (props.length)
      parts.push(
        this.section(
          "Props",
          props.map(([k, v]) => el("li", {}, el("code", {}, k), ` ${v}`)),
        ),
      );
    if (n.members) parts.push(this.members(n));
    for (const kind of Object.keys(OUT_LABEL) as EdgeKind[]) {
      const out = (this.out.get(n.id) ?? []).filter((e) => e.kind === kind);
      if (out.length)
        parts.push(
          this.section(
            OUT_LABEL[kind],
            out.map((e) => this.link(e.to, [this.usage(e), e.mode ? `(${e.mode})` : ""].filter(Boolean).join(" "))),
          ),
        );
      const into = (this.into.get(n.id) ?? []).filter((e) => e.kind === kind);
      if (into.length)
        parts.push(
          this.section(
            IN_LABEL[kind],
            into.map((e) => this.link(e.from)),
          ),
        );
    }
    this.details.replaceChildren(...parts);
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
  }

  /** Zoom to `k` keeping the world point under (px, py), in viewport pixels, where it is. */
  zoomAt(k: number, px: number, py: number) {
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
    const boxes = [...this.lay.placed.values()].filter((p) => (!ids || ids.has(p.id)) && this.shown(p.id));
    if (!boxes.length) return;
    const left = Math.min(...boxes.map((p) => p.x));
    const top = Math.min(...boxes.map((p) => p.y));
    const width = Math.max(...boxes.map((p) => p.x + p.w)) - left;
    const height = Math.max(...boxes.map((p) => p.y + p.h)) - top;
    const { w, h } = this.size();
    const margin = 48;
    const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((w - margin * 2) / width, (h - margin * 2) / height, 1.2)));
    this.cam = { k, x: (w - width * k) / 2 - left * k, y: (h - height * k) / 2 - top * k };
    this.applyCamera();
  }

  /** Bring one box to the middle at a zoom its name can be read at. */
  centre(id: string) {
    const p = this.lay.placed.get(id)!;
    const { w, h } = this.size();
    const k = Math.max(this.cam.k, 0.8);
    this.cam = { k, x: w / 2 - (p.x + p.w / 2) * k, y: h / 2 - (p.y + p.h / 2) * k };
    this.applyCamera();
  }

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
        const r = view.getBoundingClientRect();
        if (e.shiftKey) {
          this.cam.x -= e.deltaX || e.deltaY;
          this.applyCamera();
        } else this.zoomAt(this.cam.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false },
    );
    view.addEventListener("pointerdown", (e) => {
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
    this.scopeSelect.addEventListener("change", () => this.setScope(this.scopeSelect.value, true, null));
    addEventListener("keydown", this.keys);
  }

  onKey(e: KeyboardEvent) {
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
    this.root.remove();
  }
}

const STYLE = `
.eg-graph, .eg-graph * { box-sizing: border-box; }
.eg-graph { --eg-bg: #f4f4f2; --eg-fg: #1d1d1b; --eg-muted: #6d6d68; --eg-line: #dcdcd6; --eg-panel: #fff; --eg-accent: #3b5bdb;
  --eg-view: #dbe4ff; --eg-view-line: #4c6ef5; --eg-ui: #d3f9d8; --eg-ui-line: #37b24d; --eg-viewmodel: #e5dbff; --eg-viewmodel-line: #7048e8;
  --eg-interface: #f3f0ff; --eg-interface-line: #9775fa; --eg-service: #fff3bf; --eg-service-line: #f08c00; --eg-boundary: #f1f3f5; --eg-boundary-line: #868e96;
  --eg-write: #e03131; --eg-read: #1971c2; --eg-call: #2f9e44;
  position: fixed; inset: 0; background: var(--eg-bg); color: var(--eg-fg); font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
@media (prefers-color-scheme: dark) {
  .eg-graph { --eg-bg: #1b1b1d; --eg-fg: #ececea; --eg-muted: #9a9a94; --eg-line: #34343a; --eg-panel: #252528; --eg-accent: #7c94ff;
    --eg-view: #243066; --eg-view-line: #748ffc; --eg-ui: #1b4332; --eg-ui-line: #51cf66; --eg-viewmodel: #3b2a73; --eg-viewmodel-line: #9775fa;
    --eg-interface: #2a2347; --eg-interface-line: #7950f2; --eg-service: #4a3a0c; --eg-service-line: #fcc419; --eg-boundary: #2c2c30; --eg-boundary-line: #868e96; }
}
.eg-toolbar { position: absolute; top: 0; left: 0; right: 0; height: 44px; display: flex; align-items: center; gap: 8px; padding: 0 12px; background: var(--eg-panel); border-bottom: 1px solid var(--eg-line); z-index: 2; }
.eg-toolbar a { color: var(--eg-accent); text-decoration: none; }
.eg-title { margin-right: 8px; }
.eg-toolbar select, .eg-toolbar input, .eg-toolbar button { font: inherit; color: inherit; background: var(--eg-bg); border: 1px solid var(--eg-line); border-radius: 6px; padding: 3px 8px; }
.eg-toolbar button { cursor: pointer; }
.eg-toolbar input { width: 220px; }
.eg-toolbar select { max-width: 220px; }
.eg-count, .eg-zoom { color: var(--eg-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.eg-zoom { display: inline-block; min-width: 44px; text-align: center; }
.eg-problems { color: var(--eg-write); cursor: help; }
.eg-kinds { position: absolute; left: 16px; bottom: 16px; z-index: 1; display: grid; gap: 4px; padding: 8px; background: var(--eg-panel); border: 1px solid var(--eg-line); border-radius: 8px; }
.eg-kinds button { font: inherit; color: inherit; background: var(--eg-bg); border: 1px solid var(--eg-line); border-radius: 6px; padding: 3px 8px; cursor: pointer; text-align: left; }
.eg-kind[aria-pressed="false"] { opacity: .45; text-decoration: line-through; }
.eg-kind { border-left-width: 4px !important; white-space: nowrap; }
.eg-kinds .eg-view { border-left-color: var(--eg-view-line) !important; } .eg-kinds .eg-ui { border-left-color: var(--eg-ui-line) !important; }
.eg-kinds .eg-viewmodel { border-left-color: var(--eg-viewmodel-line) !important; } .eg-kinds .eg-interface { border-left-color: var(--eg-interface-line) !important; }
.eg-kinds .eg-service { border-left-color: var(--eg-service-line) !important; } .eg-kinds .eg-boundary { border-left-color: var(--eg-boundary-line) !important; }
.eg-zoomer { display: flex; gap: 4px; align-items: center; }
.eg-viewport { position: absolute; inset: 44px 0 0 0; overflow: hidden; touch-action: none; cursor: grab; outline: none;
  background-image: radial-gradient(var(--eg-line) 1px, transparent 1px); background-size: 24px 24px; }
.eg-viewport:active { cursor: grabbing; }
.eg-canvas { width: 100%; height: 100%; display: block; }
.eg-empty { position: absolute; top: 0; left: 0; margin: 0; padding: 24px; color: var(--eg-muted); }
.eg-edge { fill: none; stroke-width: 1.25; vector-effect: non-scaling-stroke; opacity: .55; }
.eg-e-renders { stroke: var(--eg-muted); }
.eg-e-uses { stroke: var(--eg-read); } .eg-e-uses-write { stroke: var(--eg-write); }
.eg-e-provides { stroke: var(--eg-call); stroke-dasharray: 6 3; }
.eg-e-implements { stroke: var(--eg-viewmodel-line); stroke-dasharray: 2 3; }
.eg-e-depends { stroke: var(--eg-service-line); } .eg-e-depends-late { stroke: var(--eg-service-line); stroke-dasharray: 5 3; }
.eg-faded { opacity: .12; }
.eg-hot-edge { opacity: 1; stroke-width: 2; marker-end: url(#eg-arrow); }
.eg-node rect { fill: var(--eg-boundary); stroke: var(--eg-boundary-line); stroke-width: 1.25; vector-effect: non-scaling-stroke; }
.eg-node text { fill: var(--eg-fg); font-size: 12px; pointer-events: none; user-select: none; }
.eg-node { cursor: pointer; }
.eg-node.eg-view rect { fill: var(--eg-view); stroke: var(--eg-view-line); } .eg-node.eg-ui rect { fill: var(--eg-ui); stroke: var(--eg-ui-line); }
.eg-node.eg-viewmodel rect { fill: var(--eg-viewmodel); stroke: var(--eg-viewmodel-line); } .eg-node.eg-interface rect { fill: var(--eg-interface); stroke: var(--eg-interface-line); stroke-dasharray: 4 2; }
.eg-node.eg-service rect { fill: var(--eg-service); stroke: var(--eg-service-line); } .eg-node.eg-boundary rect { stroke-dasharray: 2 2; }
.eg-node.eg-dim { opacity: .18; } .eg-node.eg-hidden { display: none; }
.eg-node.eg-near rect { stroke-width: 2.5; } .eg-node.eg-selected rect { stroke: var(--eg-accent); stroke-width: 3; }
.eg-node.eg-match rect { stroke: var(--eg-write); stroke-width: 3; }
.eg-far .eg-node text { display: none; }
.eg-details { position: absolute; top: 44px; right: 0; bottom: 0; width: 320px; overflow: auto; padding: 16px; background: var(--eg-panel); border-left: 1px solid var(--eg-line); z-index: 1; display: none; }
.eg-has-details .eg-details { display: block; }
.eg-details header { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.eg-details h2 { margin: 0; font-size: 16px; word-break: break-all; }
.eg-details h3 { margin: 16px 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--eg-muted); }
.eg-details ul { list-style: none; margin: 0; padding: 0; } .eg-details li { padding: 2px 0; }
.eg-details code { font: 12px ui-monospace, monospace; } .eg-details small { color: var(--eg-muted); }
.eg-meta { margin: 4px 0; color: var(--eg-muted); font: 12px ui-monospace, monospace; word-break: break-all; } .eg-meta a { color: var(--eg-accent); }
.eg-note { color: var(--eg-write); }
.eg-badge { font-size: 10px; text-transform: uppercase; padding: 1px 6px; border-radius: 999px; background: var(--eg-boundary); border: 1px solid var(--eg-boundary-line); }
.eg-badge.eg-view { background: var(--eg-view); } .eg-badge.eg-ui { background: var(--eg-ui); } .eg-badge.eg-viewmodel { background: var(--eg-viewmodel); }
.eg-badge.eg-interface { background: var(--eg-interface); } .eg-badge.eg-service { background: var(--eg-service); }
.eg-link { font: inherit; color: var(--eg-accent); background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
.eg-link:hover { text-decoration: underline; }
.eg-marks { margin-left: 8px; } .eg-mark { display: inline-block; min-width: 16px; text-align: center; margin-right: 2px; border-radius: 4px; font: 700 10px/16px ui-monospace, monospace; text-decoration: none; color: #fff; cursor: help; }
.eg-mark-R { background: var(--eg-read); } .eg-mark-W { background: var(--eg-write); } .eg-mark-C { background: var(--eg-call); } .eg-mark-p { background: var(--eg-muted); }
.eg-help { position: absolute; inset: 0; z-index: 3; display: grid; place-items: center; background: rgba(0,0,0,.35); }
.eg-help > div { background: var(--eg-panel); border-radius: 12px; padding: 20px 24px; min-width: 320px; }
.eg-help h2 { margin: 0 0 8px; font-size: 16px; } .eg-help td { padding: 4px 12px 4px 0; }
.eg-help kbd { font: 12px ui-monospace, monospace; border: 1px solid var(--eg-line); border-bottom-width: 2px; border-radius: 4px; padding: 0 5px; }
`;
