/** The graph of views, ViewModels and services built from the plugin's analysis (src/vite/graph.ts). */
import { describe, it, expect, afterAll } from "vitest";
import { Project } from "../../src/vite/analyze.ts";
import { buildGraph } from "../../src/vite/graph.ts";
import { graphModule, serveGraph } from "../../src/vite/graph_server.ts";
import {
  collapseViewModels,
  neighbourhood,
  reachable,
  roots,
  type GraphData,
  type GraphEdge,
  type GraphMember,
  type GraphNode,
} from "../../src/graph.ts";
import { cleanup, writeProject, type Files } from "./helpers.ts";

afterAll(cleanup);

const options = {
  include: "src/**/*.ts",
  stories: "src/**/*.stories.ts",
  tagPrefix: "x",
  mode: "production",
  boundaries: ["Backend", "Sink"],
};

const files: Files = {
  "index.html": `<!doctype html><html><body><x-app></x-app></body></html>`,
  "src/types.ts": `
export interface Backend { readonly name: string }
export interface AppViewModel { readonly text: string; draft: string; save(): void }
export interface RowViewModel { readonly text: string; readonly extra: string }
export interface Clock { now(): number }
export interface Sink { put(x: string): void }`,
  "src/models.ts": `
import { Lazy, Factory, Started } from "@earkeep/framework";
import type { Backend, AppViewModel, RowViewModel, Clock, Sink } from "./types";
export class Store { items: string[] = []; }
export class AppViewModelImpl implements AppViewModel {
  draft = "";
  constructor(private readonly backend: Backend, private readonly store: Store, private readonly clock: Lazy<Clock>) {}
  get text() { return this.backend.name; }
  save() {}
}
export class RowViewModelImpl implements RowViewModel {
  text = "row";
  extra = "";
  constructor(private readonly sink: Factory<Sink>, private readonly started: Started<Store>) {}
}`,
  "src/app.services.ts": `
import type { Clock } from "./types";
export { AppViewModelImpl, Store } from "./models";
export const clock = (): Clock => ({ now: () => 1 });`,
  "src/app_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel, Backend, Sink } from "./types";
import type { RowViewModelImpl } from "./models";
import "./item_row_view";
import "./badge";
@container<[typeof import("./app.services.ts"), typeof RowViewModelImpl], [Backend, Sink]>()
export class AppView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) {
    return html\`<p>\${vm.text}</p><input .value=\${vm.draft} @input=\${(e: Event) => (vm.draft = (e.target as HTMLInputElement).value)}>
      <button @click=\${() => vm.save()}>save</button><x-item-row></x-item-row><x-badge label="a"></x-badge>\`;
  }
}`,
  "src/item_row_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}\${vm.extra}</b><x-badge label="b"></x-badge>\`; }
}`,
  "src/badge.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Badge extends UIElement<{ label: string; count?: number }> {
  render(props: { label: string; count?: number }) { return html\`<i>\${props.label}</i>\`; }
}`,
};

function graph(extra: Files = {}): GraphData {
  const root = writeProject({ ...files, ...extra });
  const a = new Project(root, options).analysis();
  return buildGraph(a, (f) => f.slice(root.length + 1), root);
}

const byName = (g: GraphData, name: string) => g.nodes.find((n) => n.name === name)!;
const edge = (g: GraphData, from: string, to: string, kind?: string) =>
  g.edges.find((e) => e.from === byName(g, from).id && e.to === byName(g, to).id && (!kind || e.kind === kind));

describe("the nodes", () => {
  const g = graph();

  it("holds views, elements, view models, services and boundaries, each once, with where they are (GAL-18)", () => {
    const kinds = Object.fromEntries(g.nodes.map((n) => [n.name, n.kind]));
    expect(kinds).toMatchObject({
      AppView: "view",
      ItemRowView: "view",
      Badge: "ui",
      AppViewModel: "viewmodel",
      RowViewModel: "viewmodel",
      AppViewModelImpl: "service",
      RowViewModelImpl: "service",
      Store: "service",
      clock: "service",
      Backend: "boundary",
      Clock: "interface",
      Sink: "boundary",
    });
    expect(new Set(g.nodes.map((n) => n.id)).size).toBe(g.nodes.length);
    expect(byName(g, "AppView")).toMatchObject({ tag: "x-app", file: "src/app_view.ts" });
    expect(byName(g, "AppView").line).toBeGreaterThan(5);
    expect(byName(g, "clock")).toMatchObject({ fn: true, file: "src/app.services.ts" });
    expect(byName(g, "Badge").props).toEqual({ label: "string", count: "number" });
    expect(g.root).toBe(byName(g, "AppView").id);
    expect(g.errors).toEqual([]);
  });

  it("lists the members of a view model with who reads, writes and calls each (GAL-19)", () => {
    const vm = byName(g, "AppViewModel");
    const app = byName(g, "AppView").id;
    const member = (name: string) => vm.members!.find((m) => m.name === name)!;
    expect(member("text")).toMatchObject({ kind: "property", readonly: true, readBy: [app], writtenBy: [], calledBy: [] });
    expect(member("draft")).toMatchObject({ kind: "property", readonly: false, readBy: [app], writtenBy: [app] });
    expect(member("save")).toMatchObject({ kind: "method", calledBy: [app], readBy: [] });
  });
});

describe("the edges (GAL-18)", () => {
  const g = graph();

  it("a view renders the elements in its template, once each", () => {
    expect(edge(g, "AppView", "ItemRowView", "renders")).toBeTruthy();
    expect(edge(g, "AppView", "Badge", "renders")).toBeTruthy();
    expect(edge(g, "ItemRowView", "Badge", "renders")).toBeTruthy();
    expect(g.edges.filter((e) => e.kind === "renders")).toHaveLength(3);
  });

  it("a view uses its view model, with the members it reads, writes and calls on the edge", () => {
    expect(edge(g, "AppView", "AppViewModel", "uses")).toMatchObject({
      read: ["draft", "text"],
      written: ["draft"],
      called: ["save"],
    });
    expect(edge(g, "ItemRowView", "RowViewModel", "uses")).toMatchObject({ read: ["extra", "text"], written: [], called: [] });
  });

  it("a view provides the services its declaration lists, and a service implements the interfaces it answers", () => {
    expect(edge(g, "AppView", "AppViewModelImpl", "provides")).toBeTruthy();
    expect(edge(g, "AppView", "RowViewModelImpl", "provides")).toBeTruthy();
    expect(edge(g, "AppView", "clock", "provides")).toBeTruthy();
    expect(edge(g, "ItemRowView", "RowViewModelImpl", "provides")).toBeUndefined();
    expect(edge(g, "AppViewModelImpl", "AppViewModel", "implements")).toBeTruthy();
    expect(edge(g, "clock", "Clock", "implements")).toBeTruthy();
  });

  it("a service depends on its constructor parameters, marked when Lazy, Factory or Started", () => {
    expect(edge(g, "AppViewModelImpl", "Backend", "depends")).toBeTruthy();
    expect(edge(g, "AppViewModelImpl", "Backend", "depends")!.mode).toBeUndefined();
    expect(edge(g, "AppViewModelImpl", "Store", "depends")).toBeTruthy();
    expect(edge(g, "AppViewModelImpl", "Clock", "depends")!.mode).toBe("lazy");
    expect(edge(g, "RowViewModelImpl", "Sink", "depends")!.mode).toBe("factory");
    expect(edge(g, "RowViewModelImpl", "Store", "depends")!.mode).toBe("started");
  });

  it("never points at a node that is not there", () => {
    const ids = new Set(g.nodes.map((n) => n.id));
    for (const e of g.edges) expect([ids.has(e.from), ids.has(e.to)]).toEqual([true, true]);
  });
});

describe("what could not be followed", () => {
  it("carries the reason on the view, and the build problems on the graph", () => {
    const g = graph({
      "src/item_row_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
declare const opaque: { vm: unknown };
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { opaque.vm = vm; return html\`<b></b>\`; }
}`,
    });
    expect(byName(g, "ItemRowView").escaped).toBeTruthy();
    expect(edge(g, "ItemRowView", "RowViewModel", "uses")).toBeTruthy();
  });

  it("marks members handed to code that cannot be read", () => {
    const g = graph({
      "src/item_row_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
declare function show(m: { readonly text: string }): string;
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`\${show(vm)}\${vm.extra}\`; }
}`,
    });
    expect(byName(g, "RowViewModel").members!.find((m) => m.name === "text")!.passedBy).toEqual([byName(g, "ItemRowView").id]);
    expect(edge(g, "ItemRowView", "RowViewModel", "uses")!.passed).toEqual(["text"]);
  });

  it("leaves a view with no view model on no uses edge", () => {
    const g = graph({
      "src/badge.ts": files["src/badge.ts"] + `\nexport class Plain extends UIElement<{}> { render() { return html\`<u></u>\`; } }`,
    });
    expect(g.edges.filter((e) => e.kind === "uses")).toHaveLength(2);
  });
});

describe("views that share a view model", () => {
  it("lists each member once, read by every view that reads it", () => {
    const g = graph({
      "src/other_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel } from "./types";
@container<[], [AppViewModel]>()
export class OtherView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<i>\${vm.text}\${vm.draft}</i>\`; }
}`,
    });
    const vm = byName(g, "AppViewModel");
    expect(vm.members!.map((m) => m.name).sort()).toEqual(["draft", "save", "text"]);
    expect(vm.members!.find((m) => m.name === "text")!.readBy).toHaveLength(2);
    expect(g.edges.filter((e) => e.kind === "uses" && e.to === vm.id)).toHaveLength(2);
  });

  it("leaves out a view whose view model is not a named interface", () => {
    const g = graph({
      "src/inline_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
@container<[], []>()
export class InlineView extends ViewElement<{ readonly a: string }> {
  render(vm: { readonly a: string }) { return html\`<i>\${vm.a}</i>\`; }
}`,
    });
    expect(byName(g, "InlineView")).toBeTruthy();
    expect(g.edges.some((e) => e.from === byName(g, "InlineView").id)).toBe(false);
  });
});

describe("a view model that is a class", () => {
  it("keeps the members of the class a view names, which a service builds", () => {
    const g = graph({
      "src/store_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import { Store } from "./models";
@container<[typeof Store], []>()
export class StoreView extends ViewElement<Store> {
  render(vm: Store) { return html\`<i>\${vm.items}</i>\`; }
}`,
    });
    const store = byName(g, "Store");
    expect(store.kind).toBe("service");
    expect(store.members!.find((m) => m.name === "items")!.readBy).toEqual([byName(g, "StoreView").id]);
  });
});

describe("two parameters of one type", () => {
  it("draws both dependencies, each with how it is taken", () => {
    const g = graph({
      "src/dual.ts": `
import { Lazy } from "@earkeep/framework";
import { Store } from "./models";
export class Dual { constructor(readonly now: Store, readonly later: Lazy<Store>) {} }`,
    });
    const modes = g.edges.filter((e) => e.kind === "depends" && e.from === byName(g, "Dual").id && e.to === byName(g, "Store").id);
    expect(modes.map((e) => e.mode ?? "plain").sort()).toEqual(["lazy", "plain"]);
  });
});

describe("the dev server's middleware", () => {
  it("answers 500 with the message when the analysis throws, instead of leaving the request open", async () => {
    let handler!: (req: unknown, res: unknown, next: () => void) => Promise<void>;
    const server = { middlewares: { use: (fn: typeof handler) => (handler = fn) }, transformIndexHtml: async () => "" };
    serveGraph(
      server as never,
      { route: "/__graph", gallery: null, stylesheet: null, apps: [] },
      () => {
        throw new Error("half an edit");
      },
      "/",
    );
    const sent: { status?: number; body?: string } = {};
    const res = {
      setHeader() {},
      set statusCode(s: number) {
        sent.status = s;
      },
      end: (b: string) => (sent.body = b),
    };
    await handler({ url: "/__graph/data.json" }, res, () => {});
    expect(sent).toEqual({ status: 500, body: JSON.stringify({ error: "half an edit" }) });
    let passed = false;
    await handler({ url: "/other" }, res, () => (passed = true));
    expect(passed).toBe(true);
  });
});

describe("the module the graph page runs", () => {
  it("starts the page with the data, the way back and the apps, and loads the host's stylesheet when there is one", () => {
    const apps = [{ name: "Desktop", root: "AppView" }];
    const plain = graphModule({ route: "/__graph", gallery: "/__gallery", stylesheet: null, apps: [] });
    expect(plain).not.toContain("css");
    expect(plain).toContain('startGraph({"data":"/__graph/data.json","gallery":"/__gallery","apps":[]})');
    const themed = graphModule({ route: "/__graph", gallery: null, stylesheet: "/abs/graph.css", apps });
    expect(themed.split("\n")[1]).toBe('import "/abs/graph.css";');
    expect(themed).toContain(JSON.stringify(apps));
  });
});

describe("questions asked of a graph", () => {
  const g = graph();

  it("reachable keeps what hangs off a view, and what implements the interfaces reached", () => {
    const row = reachable(g, byName(g, "ItemRowView").id);
    expect(row.nodes.map((n) => n.name).sort()).toEqual(
      ["Badge", "ItemRowView", "RowViewModel", "RowViewModelImpl", "Sink", "Store"].sort(),
    );
    expect(row.root).toBe(byName(g, "ItemRowView").id);
    expect(row.edges.every((e) => row.nodes.some((n) => n.id === e.from) && row.nodes.some((n) => n.id === e.to))).toBe(true);
    expect(reachable(g, byName(g, "AppView").id).nodes).toHaveLength(g.nodes.length);
  });

  it("roots are the views nothing renders", () => {
    expect(roots(g).map((n) => n.name)).toEqual(["AppView"]);
  });

  it("neighbourhood is a node and what is one edge from it either way", () => {
    const near = neighbourhood(g, byName(g, "Store").id);
    expect([...near].map((id) => g.nodes.find((n) => n.id === id)!.name).sort()).toEqual(
      ["AppView", "AppViewModelImpl", "RowViewModelImpl", "Store"].sort(),
    );
  });
});

describe("the package of a node", () => {
  // The project is the package @t/app, and src/inner/ is a package of its own, @t/inner.
  const root = writeProject({
    ...files,
    "package.json": JSON.stringify({ name: "@t/app" }),
    "src/inner/package.json": JSON.stringify({ name: "@t/inner" }),
    "src/inner/inner_badge.ts": `
import { UIElement, html } from "@earkeep/framework";
export class InnerBadge extends UIElement<{}> {
  render() { return html\`<u></u>\`; }
}`,
  });
  const project = new Project(root, options);
  const g = buildGraph(
    project.analysis(),
    (f) => f.slice(root.length + 1),
    root,
    undefined,
    (t) => project.packageOfToken(t),
  );

  it("is the nearest package.json's name, for views, services and interfaces alike", () => {
    expect(byName(g, "AppView").package).toBe("@t/app");
    expect(byName(g, "Store").package).toBe("@t/app");
    expect(byName(g, "AppViewModel").package).toBe("@t/app");
    expect(byName(g, "InnerBadge").package).toBe("@t/inner");
  });

  it("is absent for a token no package owns, and for every node when the host names no packages", () => {
    expect(project.packageOfToken("npm:lit/index#Foo")).toBeNull();
    expect(project.packageOfToken("global#Array")).toBeNull();
    expect(byName(graph(), "AppView").package).toBeUndefined();
  });
});

describe("folding the ViewModel interfaces into edges (GAL-27)", () => {
  const g = collapseViewModels(graph());

  it("leaves no ViewModel interface that something implements", () => {
    expect(g.nodes.filter((n) => n.kind === "viewmodel")).toEqual([]);
    expect(g.nodes.find((n) => n.name === "AppViewModel" || n.name === "RowViewModel")).toBeUndefined();
    const ids = new Set(g.nodes.map((n) => n.id));
    for (const e of g.edges) expect([ids.has(e.from), ids.has(e.to)]).toEqual([true, true]);
  });

  it("gives a view one edge to its implementation, labelled, with what it reads, writes and calls, and the provides merged in", () => {
    expect(edge(g, "AppView", "AppViewModelImpl", "uses")).toMatchObject({
      label: "AppViewModel",
      provided: true,
      read: ["draft", "text"],
      written: ["draft"],
      called: ["save"],
    });
    expect(edge(g, "AppView", "AppViewModelImpl", "provides")).toBeUndefined();
    expect(edge(g, "ItemRowView", "RowViewModelImpl", "uses")).toMatchObject({ label: "RowViewModel", read: ["extra", "text"] });
    expect(edge(g, "ItemRowView", "RowViewModelImpl", "uses")!.provided).toBeUndefined();
    // A service the view provides and does not use as a ViewModel keeps its provides edge.
    expect(edge(g, "AppView", "RowViewModelImpl", "provides")).toBeTruthy();
    expect(edge(g, "AppView", "clock", "provides")).toBeTruthy();
  });

  it("moves the members to the implementation, which names the interface", () => {
    const impl = byName(g, "AppViewModelImpl");
    expect(impl.answers).toEqual(["AppViewModel"]);
    expect(impl.members!.map((m) => m.name).sort()).toEqual(["draft", "save", "text"]);
    expect(byName(g, "RowViewModelImpl").answers).toEqual(["RowViewModel"]);
    expect(byName(g, "AppView").members).toBeUndefined();
  });

  it("does not change the graph it is given, and the other questions still hold on the folded graph", () => {
    const raw = graph();
    const before = JSON.stringify(raw);
    collapseViewModels(raw);
    expect(JSON.stringify(raw)).toBe(before);
    const row = reachable(g, byName(g, "ItemRowView").id);
    expect(row.nodes.map((n) => n.name).sort()).toEqual(["Badge", "ItemRowView", "RowViewModelImpl", "Sink", "Store"].sort());
  });

  describe("by hand", () => {
    const node = (id: string, kind: GraphNode["kind"], extra: Partial<GraphNode> = {}): GraphNode => ({ id, kind, name: id, ...extra });
    const member = (name: string, by: Partial<GraphMember>): GraphMember => ({
      name,
      kind: "property",
      readonly: false,
      readBy: [],
      writtenBy: [],
      calledBy: [],
      passedBy: [],
      ...by,
    });
    const data = (nodes: GraphNode[], edges: GraphEdge[]): GraphData => ({ dir: "/", root: null, nodes, edges, errors: [] });

    it("keeps an interface nothing implements, as an interface node with its edges", () => {
      const out = collapseViewModels(
        data([node("v", "view"), node("VM", "viewmodel")], [{ from: "v", to: "VM", kind: "uses", read: ["a"] }]),
      );
      expect(out.nodes.map((n) => [n.id, n.kind])).toEqual([
        ["v", "view"],
        ["VM", "interface"],
      ]);
      expect(out.edges).toEqual([{ from: "v", to: "VM", kind: "uses", read: ["a"] }]);
    });

    it("draws one labelled edge to each implementation, and moves a dependency on the interface the same way", () => {
      const out = collapseViewModels(
        data(
          [node("v", "view"), node("VM", "viewmodel"), node("A", "service"), node("B", "service"), node("C", "service")],
          [
            { from: "v", to: "VM", kind: "uses", read: ["x"] },
            { from: "A", to: "VM", kind: "implements" },
            { from: "B", to: "VM", kind: "implements" },
            { from: "C", to: "A", kind: "depends", mode: "lazy" },
            { from: "C", to: "VM", kind: "depends", mode: "lazy" },
            { from: "C", to: "B", kind: "depends", mode: "lazy" },
          ],
        ),
      );
      expect(out.edges.map((e) => `${e.kind} ${e.from} ${e.to} ${e.label}`)).toEqual([
        "uses v A VM",
        "uses v B VM",
        "depends C A VM",
        "depends C B VM",
      ]);
    });

    it("joins the labels and members when a service answers two interfaces, and keeps a service the view uses directly", () => {
      const out = collapseViewModels(
        data(
          [
            node("v", "view"),
            node("w", "view"),
            node("P", "viewmodel", { members: [member("a", { readBy: ["v"] }), member("b", { readBy: ["v"] })] }),
            node("Q", "viewmodel", { members: [member("a", { writtenBy: ["w"] })] }),
            node("S", "service"),
            node("D", "service", { members: [member("z", { readBy: ["w"] })] }),
          ],
          [
            { from: "v", to: "P", kind: "uses", read: ["a"] },
            { from: "v", to: "Q", kind: "uses", read: ["b"], written: ["a"] },
            { from: "S", to: "P", kind: "implements" },
            { from: "S", to: "Q", kind: "implements" },
            { from: "w", to: "D", kind: "uses", read: ["z"] },
            { from: "w", to: "D", kind: "provides" },
          ],
        ),
      );
      expect(out.edges).toEqual([
        { from: "v", to: "S", kind: "uses", read: ["a", "b"], written: ["a"], label: "P, Q" },
        { from: "w", to: "D", kind: "uses", read: ["z"], provided: true },
      ]);
      expect(byName(out, "S").answers).toEqual(["P", "Q"]);
      expect(byName(out, "S").members!.map((m) => [m.name, m.readBy, m.writtenBy])).toEqual([
        ["a", ["v"], ["w"]],
        ["b", ["v"], []],
      ]);
      expect(byName(out, "D").answers).toBeUndefined();
    });

    it("merges by name with the members a service has as a class ViewModel itself", () => {
      const out = collapseViewModels(
        data(
          [
            node("v1", "view"),
            node("VM", "viewmodel", { members: [member("count", { readBy: ["v2"] })] }),
            node("S", "service", { members: [member("count", { readBy: ["v1"] })] }),
          ],
          [
            { from: "v1", to: "S", kind: "uses" },
            { from: "S", to: "VM", kind: "implements" },
          ],
        ),
      );
      expect(byName(out, "S").members!.map((m) => [m.name, m.readBy])).toEqual([["count", ["v1", "v2"]]]);
    });

    it("does not make an edge from a service to itself", () => {
      const out = collapseViewModels(
        data(
          [node("VM", "viewmodel"), node("A", "service")],
          [
            { from: "A", to: "VM", kind: "implements" },
            { from: "A", to: "VM", kind: "depends" },
          ],
        ),
      );
      expect(out.edges).toEqual([]);
    });
  });
});
