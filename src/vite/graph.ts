/** The graph of views, ViewModels and services (`src/graph.ts`), built from the analysis: the template tags of each
 * view, what its `@container` declaration provides, what each service takes, and what each view reads, writes and calls
 * on its ViewModel (`Analysis.viewModelUse`). */
import type { Analysis, DepSpec } from "./analyze.ts";
import type { ServiceInfo } from "./services.ts";
import type { GraphData, GraphEdge, GraphMember, GraphNode, GraphStory } from "../graph.ts";

const display = (token: string) => token.split("#").pop()!.split("/").pop()!;
const MODES = { lazy: "lazy", factory: "factory", started: "started" } as const;

export function buildGraph(
  a: Analysis,
  rel: (file: string) => string,
  dir: string,
  stories?: Map<string, GraphStory[]>,
  packageOf?: (token: string) => string | null,
): GraphData {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const lines = new Map(a.classes.map((c) => [c.token, c.node.getSourceFile().getLineAndCharacterOfPosition(c.node.getStart()).line + 1]));
  const edge = (e: GraphEdge) => edges.set(`${e.kind} ${e.from} ${e.to} ${e.mode ?? ""}`, e);

  for (const c of a.components) {
    nodes.set(c.cls.token, {
      id: c.cls.token,
      kind: c.kind,
      name: c.cls.name,
      tag: c.tag,
      file: rel(c.cls.file),
      line: lines.get(c.cls.token),
      props: c.props,
      ...(stories ? { stories: stories.get(c.cls.token) ?? [] } : {}),
    });
    for (const tag of c.templateTags) {
      const child = a.componentForTag(tag, c.cls.file);
      if (child && child !== c) edge({ from: c.cls.token, to: child.cls.token, kind: "renders" });
    }
  }

  const serviceNode = (s: ServiceInfo): GraphNode => ({
    id: s.key,
    kind: "service",
    name: s.name,
    file: rel(s.file),
    line: lines.get(s.key),
    ...(s.kind === "fn" ? { fn: true } : {}),
    ...(s.eager ? { eager: true } : {}),
  });
  for (const s of a.services.services.values()) nodes.set(s.key, serviceNode(s));
  for (const c of a.components)
    for (const m of c.declared?.members ?? []) {
      edge({ from: c.cls.token, to: m.service.key, kind: "provides" });
    }

  // A token no service is built under is an interface: a ViewModel when a view names it, and a boundary when no
  // service answers it at all.
  const interfaces = new Set<string>();
  const target = (token: string) => {
    if (!a.services.services.has(token)) interfaces.add(token);
    return token;
  };
  for (const s of a.services.services.values())
    for (const d of s.deps) {
      const dep = depOf(d);
      if (dep) edge({ from: s.key, to: target(dep.token), kind: "depends", ...(dep.mode ? { mode: dep.mode } : {}) });
    }

  // What code makes: an element or object that no template, container or constructor parameter brings, and the
  // entries, which an HTML page or an entry module puts in the page.
  const made = a.creations();
  for (const [from, tokens] of made.creates)
    for (const to of tokens) {
      if (!edges.has(`renders ${from} ${to} `)) edge({ from, to, kind: "creates" });
    }
  for (const [token, file] of made.entries) nodes.get(token)!.entry = file;

  const viewModels = new Map<string, GraphMember[]>();
  for (const use of a.viewModelUse) {
    const token = use.view.vmToken!;
    const view = use.view.cls.token;
    const members = viewModels.get(token) ?? [];
    viewModels.set(token, members);
    for (const [name, m] of Object.entries(use.members)) {
      const member =
        members.find((x) => x.name === name) ??
        members[members.push({ name, ...m, readBy: [], writtenBy: [], calledBy: [], passedBy: [] }) - 1];
      if (use.read.includes(name)) member.readBy.push(view);
      if (use.written.includes(name)) member.writtenBy.push(view);
      if (use.called.includes(name)) member.calledBy.push(view);
      if (use.passed.includes(name)) member.passedBy.push(view);
    }
    if (use.escaped) nodes.get(view)!.escaped = use.escaped;
    edge({ from: view, to: target(token), kind: "uses", read: use.read, written: use.written, called: use.called, passed: use.passed });
  }

  // The interfaces some service answers: the edge to what implements them.
  const answered = new Set<string>();
  for (const s of a.services.services.values())
    for (const token of s.provides) {
      if (token === s.key || !interfaces.has(token)) continue;
      answered.add(token);
      edge({ from: s.key, to: token, kind: "implements" });
    }
  for (const token of interfaces) {
    nodes.set(token, {
      id: token,
      kind: viewModels.has(token) ? "viewmodel" : answered.has(token) ? "interface" : "boundary",
      name: display(token),
    });
  }
  // The members of a view model, whether it is an interface or a class a service is built from.
  for (const [token, members] of viewModels) nodes.get(token)!.members = members;

  // Each node's package, from its token (a file's key starts with its package's name).
  if (packageOf)
    for (const n of nodes.values()) {
      const name = packageOf(n.id);
      if (name) n.package = name;
    }

  return {
    dir,
    root: a.root?.cls.token ?? null,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    ...(stories ? { storiesKnown: true } : {}),
    errors: a.errors,
  };
}

/** What a constructor parameter asks for, when it asks for a token. */
function depOf(d: DepSpec): { token: string; mode?: GraphEdge["mode"] } | null {
  if (d.kind === "props" || d.kind === "unresolved") return null;
  return d.kind === "token" ? { token: d.token } : { token: d.token, mode: MODES[d.kind] };
}
