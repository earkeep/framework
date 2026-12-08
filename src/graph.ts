/**
 * The graph of an app's views, ViewModels and services, as data: what the Vite plugin builds from its analysis
 * (`src/vite/graph.ts`), the dev server hands to the graph page, and the page lays out and draws (`graph_ui.ts`).
 * This module holds the shape and the pure questions asked of it, so the browser never loads the TypeScript compiler.
 */

/** What a node is. A `viewmodel` is the interface a view names; an `interface` is any other token a service answers;
 * a `boundary` is a token no service in the project answers (what the app's entry or an ancestor supplies). */
export type NodeKind = "view" | "ui" | "viewmodel" | "interface" | "service" | "boundary";

/**
 * How two nodes relate.
 *   renders:    a view draws an element in its template.
 *   uses:       a view reads, writes and calls the members of its ViewModel.
 *   provides:   a view's `@container` declaration provides a service (the overlay builds it for the subtree).
 *   implements: a service answers an interface token.
 *   depends:    a service takes another service, an interface or a boundary as a constructor parameter.
 */
export type EdgeKind = "renders" | "uses" | "provides" | "implements" | "depends";

export interface GraphMember {
  name: string;
  kind: "property" | "method";
  readonly: boolean;
  /** The ids of the views that read the member (or refer to it without calling it), write it, call it, or hand it on
   * to code whose body cannot be read (so whether it is read or written is unknown). */
  readBy: string[];
  writtenBy: string[];
  calledBy: string[];
  passedBy: string[];
}

/** A story that draws an element, and where the host shows it. */
export interface GraphStory {
  /** The story's canvas, as the gallery names it ("Components/Todo list"), and the story's name. */
  title: string;
  name: string;
  url: string;
}

export interface GraphNode {
  id: string;
  kind: NodeKind;
  name: string;
  /** The defining file, relative to the project root, and the line of the declaration (when it is a class). */
  file?: string;
  line?: number;
  /** An element's tag and the props it takes, by kind. */
  tag?: string;
  props?: Record<string, string>;
  /** Why the view's use of its ViewModel could not be followed. */
  escaped?: string;
  /** A ViewModel interface's members, with who reads and writes each. */
  members?: GraphMember[];
  /** The package the node's file belongs to, by the name in the nearest package.json (the graph groups its boxes by it).
   * Absent when the host does not name packages. */
  package?: string;
  /** A service built by a constructing function rather than a class. */
  fn?: boolean;
  /** A service created and started as soon as the view that provides it is ready. */
  eager?: boolean;
  /** On a view or UI element, when the graph knows the stories: those that draw it (see `src/vite/graph_stories.ts`). */
  stories?: GraphStory[];
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  /** On a `depends` edge: the parameter is a `Lazy`, `Factory` or `Started`. */
  mode?: "lazy" | "factory" | "started";
  /** On a `uses` edge: the ViewModel members the view reads, writes and calls. */
  read?: string[];
  written?: string[];
  called?: string[];
  passed?: string[];
}

export interface GraphData {
  /** The project's absolute root, to turn a node's file into a link to open. */
  dir: string;
  /** The id of the root view, when the project has one. */
  root: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Whether the graph knows the stories: a view or element without any then says it has none. */
  storiesKnown?: boolean;
  /** The build problems the analysis found (the graph is still drawn from what it could read). */
  errors: string[];
}

/** The nodes and edges that hang off `root`: the views it renders, down the tree, with their ViewModels, the services
 * they provide, what those depend on, and whatever implements an interface that is reached. */
export function reachable(data: GraphData, root: string): GraphData {
  const out = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, value: string) => map.set(key, [...(map.get(key) ?? []), value]);
  const backward = new Map<string, string[]>();
  for (const e of data.edges) {
    add(out, e.from, e.to);
    if (e.kind === "implements") add(backward, e.to, e.from);
  }
  const seen = new Set<string>([root]);
  const todo = [root];
  for (let id = todo.pop(); id !== undefined; id = todo.pop()) {
    for (const next of [...(out.get(id) ?? []), ...(backward.get(id) ?? [])]) {
      if (seen.has(next)) continue;
      seen.add(next);
      todo.push(next);
    }
  }
  return {
    ...data,
    root,
    nodes: data.nodes.filter((n) => seen.has(n.id)),
    edges: data.edges.filter((e) => seen.has(e.from) && seen.has(e.to)),
  };
}

/** The views no other view or element renders: where a scope can start. */
export function roots(data: GraphData): GraphNode[] {
  const rendered = new Set(data.edges.filter((e) => e.kind === "renders").map((e) => e.to));
  return data.nodes.filter((n) => n.kind === "view" && !rendered.has(n.id));
}

/** An app the host names: a label, and the root view (a class name or an id) its tree hangs off. */
export interface GraphApp {
  name: string;
  root: string;
}

export type ResolvedApp = GraphApp & { id: string };

/** Which of the named apps reach each node. `apps` are those whose root is a view in the graph (the others are
 * dropped, with their root's id added); `of` lists, for every node, the indexes into `apps` that reach it, in order.
 * A node no app reaches has an empty list. */
export function appMembership(data: GraphData, named: GraphApp[]): { apps: ResolvedApp[]; of: Map<string, number[]> } {
  const apps: ResolvedApp[] = [];
  for (const app of named) {
    const root = data.nodes.find((n) => n.kind === "view" && (n.id === app.root || n.name === app.root));
    if (root) apps.push({ ...app, id: root.id });
  }
  const of = new Map<string, number[]>(data.nodes.map((n) => [n.id, []]));
  apps.forEach((app, i) => {
    for (const n of reachable(data, app.id).nodes) of.get(n.id)!.push(i);
  });
  return { apps, of };
}

/** The regions the graph draws, one per package that has a node, in order: the packages of the apps' root views first
 * (in the order the apps were named), then every other package by name, then one for the nodes with no package. The
 * key of a region is its package's name (empty for the last), and so is its title. Empty when no node names a package. */
export function packageRegions(data: GraphData, apps: ResolvedApp[]): { key: string; label: string }[] {
  if (!data.nodes.some((n) => n.package)) return [];
  const own = apps.map((app) => data.nodes.find((n) => n.id === app.id)?.package ?? "").filter((name) => name);
  const rest = data.nodes.map((n) => n.package ?? "").filter((name) => name && !own.includes(name));
  const keys = [...new Set([...own, ...[...new Set(rest)].sort()])];
  const regions = keys.map((key) => ({ key, label: key }));
  return data.nodes.some((n) => !n.package) ? [...regions, { key: "", label: "No package" }] : regions;
}

/** The ids of a node and every node one edge from it, either way. */
export function neighbourhood(data: GraphData, id: string): Set<string> {
  const near = new Set([id]);
  for (const e of data.edges) {
    if (e.from === id) near.add(e.to);
    else if (e.to === id) near.add(e.from);
  }
  return near;
}
