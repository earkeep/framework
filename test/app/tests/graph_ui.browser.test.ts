/**
 * The graph page (src/graph_ui.ts) driven in this test's page, over a graph written by hand: what is drawn, the
 * selection and its details, and the pointer, wheel and key input that pan and zoom it. Layout and hit testing need a
 * real browser, so these run only in the browser project; test/build/graph_page.test.ts covers the page end to end
 * through the Vite plugin.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type { GraphApp, GraphData, GraphNode } from "../../../src/graph.ts";
import { edgeMiddle, edgePath, groupOf, startGraph, type GraphPage } from "../../../src/graph_ui.ts";

const inBrowser = !navigator.userAgent.includes("HappyDOM");

const graph: GraphData = {
  dir: "/work/app",
  root: "app",
  errors: ["App: something is off"],
  nodes: [
    { id: "app", kind: "view", name: "AppView", tag: "x-app", file: "src/app_view.ts", line: 7 },
    {
      id: "row",
      kind: "view",
      name: "RowView",
      tag: "x-row",
      file: "src/row_view.ts",
      line: 3,
      escaped: "src/row_view.ts:9 hands vm to a library",
    },
    { id: "badge", kind: "ui", name: "Badge", tag: "x-badge", props: { label: "string", count: "number" } },
    { id: "lonely", kind: "view", name: "LonelyView", tag: "x-lonely", entry: "src/main.ts" },
    {
      id: "Impl",
      kind: "service",
      name: "AppViewModelImpl",
      file: "src/models.ts",
      line: 12,
      answers: ["AppViewModel"],
      members: [
        { name: "text", kind: "property", readonly: true, readBy: ["app"], writtenBy: [], calledBy: [], passedBy: [] },
        { name: "draft", kind: "property", readonly: false, readBy: ["app"], writtenBy: ["app"], calledBy: [], passedBy: [] },
        { name: "save", kind: "method", readonly: false, readBy: [], writtenBy: [], calledBy: ["app"], passedBy: [] },
        { name: "blob", kind: "property", readonly: false, readBy: [], writtenBy: [], calledBy: [], passedBy: ["app", "gone"] },
      ],
    },
    { id: "Store", kind: "service", name: "makeStore", fn: true, eager: true, file: "src/models.ts" },
    { id: "Backend", kind: "boundary", name: "Backend" },
    { id: "Iface", kind: "interface", name: "Clock" },
  ],
  edges: [
    { from: "app", to: "row", kind: "renders" },
    { from: "row", to: "badge", kind: "renders" },
    {
      from: "app",
      to: "Impl",
      kind: "uses",
      label: "AppViewModel",
      provided: true,
      read: ["draft", "text"],
      written: ["draft"],
      called: ["save"],
      passed: ["blob"],
    },
    { from: "Impl", to: "Store", kind: "depends" },
    { from: "Impl", to: "Backend", kind: "depends" },
    { from: "Impl", to: "Iface", kind: "depends", mode: "lazy" },
    { from: "Store", to: "Iface", kind: "implements" },
    { from: "Store", to: "badge", kind: "creates" },
  ],
};

describe("the group an edge is drawn in", () => {
  it("separates a use that writes, and a dependency that is taken late", () => {
    expect(groupOf({ from: "a", to: "b", kind: "uses" })).toBe("uses");
    expect(groupOf({ from: "a", to: "b", kind: "uses", written: [] })).toBe("uses");
    expect(groupOf({ from: "a", to: "b", kind: "uses", written: ["x"] })).toBe("uses-write");
    expect(groupOf({ from: "a", to: "b", kind: "depends" })).toBe("depends");
    expect(groupOf({ from: "a", to: "b", kind: "depends", mode: "lazy" })).toBe("depends-late");
    expect(groupOf({ from: "a", to: "b", kind: "renders" })).toBe("renders");
    expect(groupOf({ from: "a", to: "b", kind: "creates" })).toBe("creates");
  });
});

describe("the curve of an edge", () => {
  const box = (x: number, y: number) => ({ x, y, w: 100, h: 28 });

  it("goes down from the bottom of the upper box to the top of the lower one", () => {
    expect(edgePath(box(0, 0), box(200, 72))).toBe("M50 28C50 50 250 50 250 72");
  });

  it("goes up from the top of the lower box when the edge points back", () => {
    expect(edgePath(box(0, 72), box(200, 0))).toBe("M50 72C50 50 250 50 250 28");
  });

  it("goes sideways between boxes on one layer, to the right or to the left", () => {
    expect(edgePath(box(0, 0), box(300, 0))).toBe("M100 14C200 14 200 14 300 14");
    expect(edgePath(box(300, 0), box(0, 0))).toBe("M300 14C200 14 200 14 100 14");
  });
});

describe.runIf(inBrowser)("the graph page", () => {
  const url = location.href;
  let page: GraphPage;
  const hot = new Map<string, () => void>();
  let body: GraphData | (() => Response) = graph;

  const start = async (query = "", config: { gallery: string | null; apps?: GraphApp[] } = { gallery: "/__gallery" }) => {
    history.replaceState(null, "", `${location.pathname}${query}`);
    page = startGraph({ data: "/graph.json", ...config }, { on: (event, cb) => void hot.set(event, cb) });
    await vi.waitFor(() => expect(page.nodeEls.size || page.viewport.querySelector(".eg-empty")).toBeTruthy());
    return page;
  };
  const node = (id: string) => page.nodeEls.get(id)!;
  const centre = (e: Element) => {
    const r = e.getBoundingClientRect();
    return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  };
  const pointer = (type: string, target: Element, init: PointerEventInit = {}) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, ...init }));
  const click = (target: Element) => {
    pointer("pointerdown", target, centre(target));
    pointer("pointerup", target, centre(target));
  };
  const key = (k: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));
  const wheel = (init: WheelEventInit) => {
    const at = page.viewport.getBoundingClientRect();
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: at.left + 200, clientY: at.top + 150, ...init });
    page.viewport.dispatchEvent(event);
    return event;
  };
  const details = () => page.details.textContent!;

  beforeEach(() => {
    body = graph;
    vi.stubGlobal("fetch", async () => (typeof body === "function" ? body() : new Response(JSON.stringify(body))));
  });
  afterEach(() => {
    page?.dispose();
    document.getElementById("earkeep-graph-style")?.remove();
    delete document.documentElement.dataset.theme;
    hot.clear();
    vi.unstubAllGlobals();
    history.replaceState(null, "", url);
  });

  describe("what is drawn", () => {
    it("draws a box for every node and counts nodes and edges", async () => {
      await start();
      expect([...page.root.querySelectorAll(".eg-node text")].map((t) => t.textContent)).toEqual(graph.nodes.map((n) => n.name));
      expect(page.count.textContent).toBe("8 nodes, 8 edges");
      // One path per kind of edge, however many edges.
      expect(page.edgeLayer.querySelectorAll("path")).toHaveLength(8);
      expect(page.edgeLayer.querySelector(".eg-e-creates")!.getAttribute("d")!.match(/M/g)).toHaveLength(1);
      expect(page.edgeLayer.querySelector(".eg-e-renders")!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
      expect(page.edgeLayer.querySelector(".eg-e-uses-write")!.getAttribute("d")!.match(/M/g)).toHaveLength(1);
      expect(page.edgeLayer.querySelector(".eg-e-depends-late")!.getAttribute("d")!.match(/M/g)).toHaveLength(1);
    });

    it("is fitted to the window with every box in it", async () => {
      await start();
      const view = page.viewport.getBoundingClientRect();
      for (const box of page.nodeEls.values()) {
        const r = box.getBoundingClientRect();
        expect(r.left).toBeGreaterThanOrEqual(view.left);
        expect(r.right).toBeLessThanOrEqual(view.right);
        expect(r.top).toBeGreaterThanOrEqual(view.top);
        expect(r.bottom).toBeLessThanOrEqual(view.bottom);
      }
    });

    it("lists the scopes: everything, and each view nothing renders, the biggest first", async () => {
      await start();
      expect([...page.scopeSelect.options].map((o) => o.textContent)).toEqual(["Everything (8 nodes)", "AppView (7)", "LonelyView (1)"]);
    });

    it("links back to the gallery when there is one, and says so when the graph holds build problems", async () => {
      await start();
      expect(page.root.querySelector<HTMLAnchorElement>(".eg-home")!.getAttribute("href")).toBe("/__gallery");
      expect(page.problems.textContent).toBe("1 build problem");
      expect(page.problems.title).toBe("App: something is off");
      page.dispose();
      body = { ...graph, errors: ["a", "b"] };
      await start("", { gallery: null });
      expect(page.root.querySelector(".eg-home")).toBeNull();
      expect(page.problems.textContent).toBe("2 build problems");
    });

    it("leaves the problems empty for a clean graph", async () => {
      body = { ...graph, errors: [] };
      await start();
      expect(page.problems.textContent).toBe("");
    });

    it("says so when the request fails, where it can be seen, once, and takes the message away when the graph comes", async () => {
      body = () => {
        throw new Error("offline");
      };
      await start();
      expect(page.viewport.querySelector(".eg-empty")!.textContent).toBe("The graph could not be loaded (offline).");
      const message = page.viewport.querySelector(".eg-empty")!.getBoundingClientRect();
      const view = page.viewport.getBoundingClientRect();
      expect(message.top).toBeGreaterThanOrEqual(view.top);
      expect(message.bottom).toBeLessThanOrEqual(view.bottom);
      await page.load(false);
      expect(page.viewport.querySelectorAll(".eg-empty")).toHaveLength(1);
      body = graph;
      await page.load(false);
      expect(page.viewport.querySelector(".eg-empty")).toBeNull();
      expect(page.nodeEls.size).toBe(8);
    });

    it("keeps the newest graph when an older answer arrives last", async () => {
      await start();
      const answers: ((r: Response) => void)[] = [];
      vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => answers.push(resolve)));
      const older = page.load(false);
      const newer = page.load(false);
      answers[1](new Response(JSON.stringify({ ...graph, nodes: [...graph.nodes, { id: "new", kind: "view", name: "NewView" }] })));
      await newer;
      answers[0](new Response(JSON.stringify(graph)));
      await older;
      expect(page.nodeEls.has("new")).toBe(true);
    });

    it("says nothing of an older request that fails after a newer one answered", async () => {
      await start();
      const answers: { ok(r: Response): void; fail(e: Error): void }[] = [];
      vi.stubGlobal("fetch", () => new Promise<Response>((ok, fail) => answers.push({ ok, fail })));
      const older = page.load(false);
      const newer = page.load(false);
      answers[1].ok(new Response(JSON.stringify(graph)));
      await newer;
      answers[0].fail(new Error("late"));
      await older;
      expect(page.viewport.querySelector(".eg-empty")).toBeNull();
    });

    it("says why when the graph cannot be loaded", async () => {
      body = () => new Response("nope", { status: 500 });
      await start();
      expect(page.viewport.querySelector(".eg-empty")!.textContent).toBe("The graph could not be loaded (500).");
    });
  });

  describe("the label of an edge", () => {
    it("names the ViewModel interface over the middle of the edge, and only on the edges that stand for one", async () => {
      await start();
      const labels = [...page.labelLayer.querySelectorAll("text")];
      expect(labels.map((t) => t.textContent)).toEqual(["AppViewModel"]);
      const mid = edgeMiddle(page.lay.placed.get("app")!, page.lay.placed.get("Impl")!);
      expect([Number(labels[0].getAttribute("x")), Number(labels[0].getAttribute("y")) - 4]).toEqual([mid.x, mid.y]);
    });

    it("goes with the boxes it joins when a kind is hidden", async () => {
      await start();
      [...page.kindBar.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Services"))!.click();
      expect(page.labelLayer.querySelectorAll("text")).toHaveLength(0);
    });

    it("is where the curve is, down or sideways", () => {
      const box = (x: number, y: number) => ({ x, y, w: 100, h: 28 });
      expect(edgeMiddle(box(0, 0), box(200, 72))).toEqual({ x: 150, y: 50 });
      expect(edgeMiddle(box(0, 72), box(200, 0))).toEqual({ x: 150, y: 50 });
      expect(edgeMiddle(box(0, 0), box(200, 0))).toEqual({ x: 150, y: 14 });
      expect(edgeMiddle(box(200, 0), box(0, 0))).toEqual({ x: 150, y: 14 });
    });
  });

  describe("selecting", () => {
    it("lights the box and its neighbours and dims the rest, with the edges of the box on top", async () => {
      await start();
      click(node("Impl").querySelector("rect")!);
      expect(page.selected).toBe("Impl");
      const state = (id: string) => [...node(id).classList].filter((c) => /^eg-(selected|near|dim)$/.test(c));
      expect(state("Impl")).toEqual(["eg-selected"]);
      for (const id of ["app", "Store", "Backend", "Iface"]) expect(state(id)).toEqual(["eg-near"]);
      for (const id of ["row", "badge", "lonely"]) expect(state(id)).toEqual(["eg-dim"]);
      expect(page.hotLayer.querySelectorAll("path")).toHaveLength(4);
      expect([...page.hotLayer.querySelectorAll("text")].map((t) => t.textContent)).toEqual(["AppViewModel"]);
      expect(page.edgeLayer.classList.contains("eg-faded")).toBe(true);
    });

    it("shows what the box is, where it is, and the neighbours as links", async () => {
      await start();
      click(node("app").querySelector("rect")!);
      expect(details()).toContain("AppView");
      expect(details()).toContain("<x-app>");
      expect(page.details.querySelector("a")!.getAttribute("href")).toBe("vscode://file//work/app/src/app_view.ts:7");
      expect(page.details.querySelector("a")!.textContent).toBe("src/app_view.ts:7");
      expect(details()).toContain("Renders");
      expect(details()).toContain("reads draft, text · writes draft · calls save · passes blob");
      expect(details()).toContain("AppViewModel · reads draft");
      expect(details()).toContain("provides it");
      expect(page.root.classList.contains("eg-has-details")).toBe(true);
    });

    it("lists a view model's members marked read, written, called or handed on, and who implements it", async () => {
      await start();
      click(node("Impl").querySelector("rect")!);
      const rows = [...page.details.querySelectorAll("section:first-of-type li")].map((li) => li.textContent);
      expect(rows).toEqual(["text readonlyR", "draftRW", "saveC", "blob?"]);
      const marks = [...page.details.querySelectorAll<HTMLElement>(".eg-mark")].map((m) => m.title);
      expect(marks).toContain("written by AppView");
      expect(marks).toContain("handed on by AppView, gone");
      expect(details()).toContain("Used by");
      expect(details()).toContain("Implements: AppViewModel");
      expect(details()).toContain("provided by it");
      expect(details()).toContain("as AppViewModel · reads draft, text");
    });

    it("shows props, a note when a view could not be followed, and a file without a line", async () => {
      await start();
      click(node("badge").querySelector("rect")!);
      expect(details()).toContain("label string");
      expect(details()).toContain("count number");
      click(node("row").querySelector("rect")!);
      expect(details()).toContain("could not be followed: src/row_view.ts:9 hands vm to a library");
      expect(page.details.querySelector("a")!.textContent).toBe("src/row_view.ts:3");
      click(node("Store").querySelector("rect")!);
      expect(page.details.querySelector("a")!.textContent).toBe("src/models.ts");
    });

    it("says what a box creates, what creates it, and the entry that puts it in the page", async () => {
      await start();
      click(node("Store").querySelector("rect")!);
      expect(details()).toContain("Creates");
      click(node("badge").querySelector("rect")!);
      expect(details()).toContain("Created by");
      click(node("lonely").querySelector("rect")!);
      expect(details()).toContain("Entry: put in the page by src/main.ts");
    });

    it("marks how a dependency is taken", async () => {
      await start();
      click(node("Impl").querySelector("rect")!);
      expect(details()).toContain("Clock (lazy)");
    });

    it("goes to a neighbour from its link in the details, and centres it", async () => {
      await start();
      click(node("app").querySelector("rect")!);
      page.details.querySelector<HTMLElement>('.eg-link[data-id="Impl"]')!.click();
      expect(page.selected).toBe("Impl");
      const view = page.viewport.getBoundingClientRect();
      const at = centre(node("Impl"));
      expect(Math.abs(at.clientX - (view.left + view.width / 2))).toBeLessThan(2);
      expect(Math.abs(at.clientY - (view.top + view.height / 2))).toBeLessThan(2);
    });

    it("selects the box a press began on when the release reports the viewport, as a captured pointer does", async () => {
      await start();
      const rect = node("row").querySelector("rect")!;
      pointer("pointerdown", rect, centre(rect));
      pointer("pointerup", page.viewport, centre(rect));
      expect(page.selected).toBe("row");
    });

    it("clears on a click on the background, and does not select after a drag", async () => {
      await start();
      click(node("app").querySelector("rect")!);
      click(page.canvas);
      expect(page.selected).toBeNull();
      expect(page.details.childElementCount).toBe(0);
      expect(page.root.classList.contains("eg-has-details")).toBe(false);
      expect(page.hotLayer.childElementCount).toBe(0);
      const rect = node("row").querySelector("rect")!;
      pointer("pointerdown", rect, centre(rect));
      pointer("pointermove", rect, { clientX: centre(rect).clientX + 40, clientY: centre(rect).clientY });
      pointer("pointerup", rect, centre(rect));
      expect(page.selected).toBeNull();
    });

    it("zooms to the neighbourhood on a double-click, and does nothing on the background", async () => {
      await start();
      const before = { ...page.cam };
      click(page.canvas);
      page.viewport.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(page.cam).toEqual(before);
      click(node("row").querySelector("rect")!);
      // The pointer is captured by the viewport, which is then the target of the double-click.
      page.viewport.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(page.selected).toBe("row");
      expect(page.cam.k).toBeGreaterThan(before.k);
    });
  });

  describe("the camera (GAL-20)", () => {
    it("zooms with the wheel around the cursor", async () => {
      await start();
      const view = page.viewport.getBoundingClientRect();
      const at = { x: 200, y: 150 };
      const world = { x: (at.x - page.cam.x) / page.cam.k, y: (at.y - page.cam.y) / page.cam.k };
      const k = page.cam.k;
      expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(true);
      expect(page.cam.k).toBeGreaterThan(k);
      expect(world.x * page.cam.k + page.cam.x).toBeCloseTo(at.x, 3);
      expect(world.y * page.cam.k + page.cam.y).toBeCloseTo(at.y, 3);
      expect(page.world.getAttribute("transform")).toContain(`scale(${page.cam.k})`);
      expect(page.zoomLabel.textContent).toBe(`${Math.round(page.cam.k * 100)}%`);
      expect(view.width).toBeGreaterThan(0);
    });

    it("zooms faster on a pinch gesture, zooms out, and stops at the limits", async () => {
      await start();
      const k = page.cam.k;
      wheel({ deltaY: 10, ctrlKey: true });
      const pinched = page.cam.k;
      expect(pinched).toBeLessThan(k);
      wheel({ deltaY: -1_000_000 });
      expect(page.cam.k).toBe(4);
      wheel({ deltaY: 1_000_000 });
      expect(page.cam.k).toBe(0.02);
    });

    it("hides the names when too far out to read them", async () => {
      await start();
      wheel({ deltaY: 1_000_000 });
      expect(page.canvas.classList.contains("eg-far")).toBe(true);
      expect(getComputedStyle(node("app").querySelector("text")!).display).toBe("none");
      page.fit(new Set(["app"]));
      expect(page.canvas.classList.contains("eg-far")).toBe(false);
    });

    it("pans with Shift and the wheel", async () => {
      await start();
      const { x } = page.cam;
      wheel({ deltaY: 30, shiftKey: true });
      expect(page.cam.x).toBe(x - 30);
      wheel({ deltaX: 12, deltaY: 30, shiftKey: true });
      expect(page.cam.x).toBe(x - 42);
    });

    it("pans by dragging, and ignores other buttons and moves of a pointer that is not down", async () => {
      await start();
      const { x, y } = page.cam;
      pointer("pointermove", page.canvas, { clientX: 100, clientY: 100 });
      pointer("pointerdown", page.canvas, { clientX: 100, clientY: 100, button: 2 });
      pointer("pointermove", page.canvas, { clientX: 140, clientY: 100 });
      expect(page.cam).toMatchObject({ x, y });
      pointer("pointerdown", page.canvas, { clientX: 100, clientY: 100 });
      // A twitch under three pixels is a click, not a drag.
      pointer("pointermove", page.canvas, { clientX: 101, clientY: 101 });
      expect(page.cam).toMatchObject({ x, y });
      pointer("pointermove", page.canvas, { clientX: 140, clientY: 130 });
      expect(page.cam).toMatchObject({ x: x + 40, y: y + 30 });
      pointer("pointermove", page.canvas, { clientX: 150, clientY: 130 });
      expect(page.cam).toMatchObject({ x: x + 50, y: y + 30 });
      pointer("pointercancel", page.canvas);
      expect(page.pointers.size).toBe(0);
      pointer("pointerup", page.canvas);
    });

    it("pinches with two pointers: their distance zooms and their middle pans", async () => {
      await start();
      const k = page.cam.k;
      pointer("pointerdown", page.canvas, { pointerId: 1, clientX: 200, clientY: 200 });
      pointer("pointerdown", page.canvas, { pointerId: 2, clientX: 300, clientY: 200 });
      pointer("pointermove", page.canvas, { pointerId: 2, clientX: 400, clientY: 200 });
      expect(page.cam.k).toBeCloseTo(k * 2, 5);
      pointer("pointerup", page.canvas, { pointerId: 2 });
      pointer("pointerup", page.canvas, { pointerId: 1 });
      expect(page.selected).toBeNull();
      expect(page.pointers.size).toBe(0);
    });

    it("fits a set of boxes, and nothing when none is shown", async () => {
      await start();
      page.fit(new Set(["badge"]));
      expect(page.cam.k).toBe(1.2);
      const { cam } = page;
      page.fit(new Set(["nobody"]));
      expect(page.cam).toEqual(cam);
    });
  });

  describe("the keys (GAL-20)", () => {
    it("zooms with + = - and resets with 0, and fits with 1 and F", async () => {
      await start();
      page.fit(null);
      const fitted = page.cam.k;
      key("+");
      expect(page.cam.k).toBeCloseTo(fitted * 1.4, 5);
      key("=");
      key("-");
      expect(page.cam.k).toBeCloseTo(fitted * 1.4, 5);
      key("0");
      expect(page.cam.k).toBe(1);
      key("1");
      expect(page.cam.k).toBeCloseTo(fitted, 5);
      click(node("row").querySelector("rect")!);
      key("f");
      expect(page.cam.k).toBeGreaterThan(fitted);
      page.select(null);
      key("f");
      expect(page.cam.k).toBeCloseTo(fitted, 5);
    });

    it("pans with the arrows, further with Shift", async () => {
      await start();
      const { x, y } = page.cam;
      key("ArrowLeft");
      key("ArrowUp", { shiftKey: true });
      expect(page.cam).toMatchObject({ x: x + 50, y: y + 200 });
      key("ArrowRight");
      key("ArrowDown", { shiftKey: true });
      expect(page.cam.x).toBeCloseTo(x, 5);
      expect(page.cam.y).toBeCloseTo(y, 5);
    });

    it("takes a capital letter as the small one, and a pinch that starts on one point as no zoom", async () => {
      await start();
      page.select("row");
      const { k } = page.cam;
      key("F");
      expect(page.cam.k).not.toBe(k);
      const kept = { ...page.cam };
      pointer("pointerdown", page.canvas, { pointerId: 1, clientX: 200, clientY: 200 });
      pointer("pointerdown", page.canvas, { pointerId: 2, clientX: 200, clientY: 200 });
      pointer("pointermove", page.canvas, { pointerId: 2, clientX: 300, clientY: 200 });
      expect(page.cam.k).toBe(kept.k);
      expect(Number.isFinite(page.cam.x)).toBe(true);
      pointer("pointerup", page.canvas, { pointerId: 2 });
      pointer("pointerup", page.canvas, { pointerId: 1 });
    });

    it("goes on when the browser refuses to change the address", async () => {
      await start();
      const refuse = vi.spyOn(history, "replaceState").mockImplementation(() => {
        throw new Error("SecurityError");
      });
      page.select("row");
      refuse.mockRestore();
      expect(page.selected).toBe("row");
    });

    it("leaves modified keys and others to the browser", async () => {
      await start();
      const { k } = page.cam;
      expect(key("+", { metaKey: true })).toBe(true);
      expect(key("x")).toBe(true);
      expect(page.cam.k).toBe(k);
    });

    it("shows the shortcuts on ?, and Escape or a click closes them", async () => {
      await start();
      key("?");
      expect(page.root.querySelector(".eg-help")!.textContent).toContain("Zoom to its neighbourhood");
      key("Escape");
      expect(page.root.querySelector(".eg-help")).toBeNull();
      page.root.querySelector<HTMLElement>("button[title=Shortcuts]")!.click();
      expect(page.root.querySelector(".eg-help")).not.toBeNull();
      page.root.querySelector<HTMLElement>(".eg-help")!.click();
      expect(page.root.querySelector(".eg-help")).toBeNull();
    });

    it("zooms with the buttons and fits with Fit", async () => {
      await start();
      const k = page.cam.k;
      page.root.querySelector<HTMLElement>("button[title='Zoom in']")!.click();
      expect(page.cam.k).toBeCloseTo(k * 1.4, 5);
      page.root.querySelector<HTMLElement>("button[title='Zoom out']")!.click();
      page.root.querySelector<HTMLElement>("button[title='Zoom to fit']")!.click();
      expect(page.cam.k).toBeCloseTo(k, 5);
    });
  });

  describe("search, kinds and scope (GAL-20)", () => {
    it("dims what does not match, counts the matches, and goes to the first on Enter", async () => {
      await start();
      page.search.value = "view";
      page.search.dispatchEvent(new Event("input"));
      expect(page.count.textContent).toBe("4 matches");
      expect(node("app").classList.contains("eg-match")).toBe(true);
      expect(node("Store").classList.contains("eg-dim")).toBe(true);
      page.search.value = "x-badge";
      page.search.dispatchEvent(new Event("input"));
      expect(page.count.textContent).toBe("1 match");
      page.search.value = "models.ts";
      page.search.dispatchEvent(new Event("input"));
      expect(page.count.textContent).toBe("2 matches");
      key("x", {}, page.search);
      expect(page.selected).toBeNull();
      key("Enter", {}, page.search);
      expect(page.selected).toBe("Impl");
      expect(new URLSearchParams(location.search).get("q")).toBe("models.ts");
    });

    it("does nothing on Enter without a match, and Escape clears the search, then the selection", async () => {
      await start();
      page.search.value = "zzz";
      page.search.dispatchEvent(new Event("input"));
      key("Enter", {}, page.search);
      expect(page.selected).toBeNull();
      expect(page.count.textContent).toBe("0 matches");
      page.search.value = "";
      key("Enter", {}, page.search);
      expect(page.selected).toBeNull();
      page.search.value = "app";
      page.select("app");
      key("Escape", {}, page.search);
      expect(page.search.value).toBe("");
      expect(page.selected).toBe("app");
      key("Escape");
      expect(page.selected).toBeNull();
    });

    it("types without the shortcuts firing, and / focuses the search", async () => {
      await start();
      const k = page.cam.k;
      key("+", {}, page.search);
      key("+", {}, page.scopeSelect);
      expect(page.cam.k).toBe(k);
      key("/");
      expect(document.activeElement).toBe(page.search);
    });

    it("hides the boxes of a kind and the edges that touch them, and brings them back", async () => {
      await start();
      const buttons = [...page.kindBar.querySelectorAll("button")];
      expect(buttons.map((b) => b.textContent)).toEqual(["Views 3", "UI elements 1", "Interfaces 1", "Services 2", "Boundaries 1"]);
      const services = buttons.find((b) => b.textContent!.startsWith("Services"))!;
      services.click();
      expect(services.getAttribute("aria-pressed")).toBe("false");
      expect(node("Impl").classList.contains("eg-hidden")).toBe(true);
      expect(page.edgeLayer.querySelector(".eg-e-depends")!.getAttribute("d")).toBe("");
      expect(page.edgeLayer.querySelector(".eg-e-renders")!.getAttribute("d")).not.toBe("");
      // The clusters follow: one left with no box hides its frame, and the titles count the boxes still shown.
      const clusters = () =>
        [...page.root.querySelectorAll(".eg-cluster-group")].map((g) => [
          g.querySelector("text")!.textContent,
          g.classList.contains("eg-hidden"),
        ]);
      expect(clusters()).toEqual([
        ["UI elements · 1", false],
        ["Views · 3", false],
        ["ViewModels · 0", true],
        ["Services · 2", false],
      ]);
      page.search.value = "impl";
      key("Enter", {}, page.search);
      expect(page.selected).toBeNull();
      page.fit(null);
      services.click();
      expect(node("Impl").classList.contains("eg-hidden")).toBe(false);
      expect(page.edgeLayer.querySelector(".eg-e-depends")!.getAttribute("d")).not.toBe("");
    });

    it("keeps the hidden kinds when the scope changes", async () => {
      await start();
      [...page.kindBar.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Views"))!.click();
      page.scopeSelect.value = "lonely";
      page.scopeSelect.dispatchEvent(new Event("change"));
      expect(page.nodeEls.size).toBe(1);
      expect(page.nodeEls.get("lonely")!.classList.contains("eg-hidden")).toBe(true);
      expect(page.kindBar.querySelector("button")!.getAttribute("aria-pressed")).toBe("false");
    });

    it("narrows to what hangs off a view, and back to everything", async () => {
      await start();
      page.scopeSelect.value = "app";
      page.scopeSelect.dispatchEvent(new Event("change"));
      expect([...page.nodeEls.keys()]).not.toContain("lonely");
      expect(page.nodeEls.size).toBe(7);
      expect(page.count.textContent).toBe("7 nodes, 8 edges");
      expect(new URLSearchParams(location.search).get("root")).toBe("app");
      page.scopeSelect.value = "";
      page.scopeSelect.dispatchEvent(new Event("change"));
      expect(page.nodeEls.size).toBe(8);
      expect(new URLSearchParams(location.search).has("root")).toBe(false);
    });
  });

  describe("the address (GAL-20)", () => {
    it("opens on the scope, the selection and the search the address names", async () => {
      await start("?root=AppView&select=Impl&q=app");
      expect(page.scope).toBe("app");
      expect(page.selected).toBe("Impl");
      expect(page.search.value).toBe("app");
      expect(details()).toContain("AppViewModelImpl");
    });

    it("lists a scope the address names even when another view renders it, and centres the selection", async () => {
      await start("?root=RowView&select=badge");
      expect([...page.scopeSelect.options].map((o) => o.textContent)).toContain("RowView (2)");
      expect(page.scopeSelect.value).toBe("row");
      expect([...page.nodeEls.keys()].sort()).toEqual(["badge", "row"]);
      const view = page.viewport.getBoundingClientRect();
      expect(Math.abs(centre(node("badge")).clientX - (view.left + view.width / 2))).toBeLessThan(2);
    });

    it("opens on everything for a scope that is not a view, and on no selection for a box that is not there", async () => {
      await start("?root=Nothing&select=ghost");
      expect(page.nodeEls.size).toBe(8);
      expect(page.selected).toBeNull();
    });
  });

  describe("an edit (GAL-20)", () => {
    it("loads the graph again when the server says a source changed, and keeps the selection and the camera", async () => {
      await start();
      click(node("badge").querySelector("rect")!);
      page.zoomBy(1.5);
      const cam = { ...page.cam };
      body = { ...graph, nodes: [...graph.nodes, { id: "new", kind: "view", name: "NewView" }], edges: graph.edges };
      hot.get("earkeep:graph")!();
      await vi.waitFor(() => expect(page.nodeEls.has("new")).toBe(true));
      expect(page.selected).toBe("badge");
      expect(page.cam).toEqual(cam);
    });

    it("drops a selection whose box is gone", async () => {
      await start();
      page.select("badge");
      body = { ...graph, nodes: graph.nodes.filter((n) => n.id !== "badge"), edges: graph.edges.filter((e) => e.to !== "badge") };
      hot.get("earkeep:graph")!();
      await vi.waitFor(() => expect(page.nodeEls.has("badge")).toBe(false));
      expect(page.selected).toBeNull();
    });
  });

  describe("apps", () => {
    // The app graph with a second root that shares a box with the first, and a box no app reaches, the boxes in the
    // packages of their apps, the shared button in a package of its own, and the boundary and the stray in none.
    const packages: Record<string, string> = {
      app: "@t/desktop-app",
      row: "@t/desktop-app",
      Impl: "@t/desktop-app",
      Store: "@t/desktop-app",
      lonely: "@t/phone-app",
      badge: "@t/ui",
      Iface: "@t/ui",
    };
    const withApps: GraphData = {
      ...graph,
      nodes: [...graph.nodes, { id: "stray", kind: "ui", name: "Stray" } as GraphNode].map((n) =>
        packages[n.id] ? { ...n, package: packages[n.id] } : n,
      ),
      edges: [...graph.edges, { from: "lonely", to: "badge", kind: "renders" }],
    };
    const apps: GraphApp[] = [
      { name: "Desktop", root: "AppView" },
      { name: "Phone", root: "lonely" },
      { name: "Gone", root: "NoSuchView" },
    ];
    const startApps = (query = "") => start(query, { gallery: null, apps });
    beforeEach(() => (body = withApps));

    it("sets one region per package, the apps' first, then the others by name, then the boxes with none, each titled (GAL-21)", async () => {
      await startApps();
      const titles = [...page.root.querySelectorAll(".eg-region-title")].map((t) => t.textContent);
      expect(titles).toEqual(["@t/desktop-app", "@t/phone-app", "@t/ui", "No package"]);
      expect(page.root.querySelectorAll("rect.eg-region")).toHaveLength(4);
      const top = (id: string) => page.lay.placed.get(id)!.y;
      const [d, p, sh, none] = page.lay.regions!;
      expect([d.y < p.y, p.y < sh.y, sh.y < none.y]).toEqual([true, true, true]);
      expect(top("badge")).toBeGreaterThanOrEqual(sh.y);
      expect(top("lonely")).toBeGreaterThanOrEqual(p.y);
      expect(top("stray")).toBeGreaterThanOrEqual(none.y);
      expect(page.root.querySelector('[data-region="@t/ui"] .eg-region-count')!.textContent).toBe("2 nodes");
    });

    it("marks each box with the apps that reach it", async () => {
      await startApps();
      const chips = (id: string) => [...node(id).querySelectorAll(".eg-chip")].map((c) => c.textContent);
      expect(chips("badge")).toEqual(["DesktopD", "PhoneP"]);
      expect(chips("lonely")).toEqual(["PhoneP"]);
      expect(chips("stray")).toEqual([]);
    });

    it("lists the apps in the details, or says no app uses the box", async () => {
      await startApps();
      page.select("badge");
      expect(details()).toContain("Used by:DesktopPhone");
      page.select("stray");
      expect(details()).toContain("Used by:no app");
    });

    it("offers each app in the scope picker and as a button, and narrows to its tree", async () => {
      await startApps();
      const options = [...page.scopeSelect.options].map((o) => o.textContent!);
      expect(options[0]).toMatch(/^Everything/);
      expect(options.slice(1, 3)).toEqual([expect.stringMatching(/^Desktop \(\d+\)$/), "Phone (2)"]);
      expect(options.filter((o) => o.startsWith("LonelyView") || o.startsWith("AppView"))).toEqual([]);
      page.scopeSelect.value = "lonely";
      page.scopeSelect.dispatchEvent(new Event("change"));
      expect([...page.nodeEls.keys()].sort()).toEqual(["badge", "lonely"]);
      // What an app shares with the others stays in its own package's region.
      expect([...page.root.querySelectorAll(".eg-region-title")].map((t) => t.textContent)).toEqual(["@t/phone-app", "@t/ui"]);
      page.kindBar.querySelector<HTMLButtonElement>('[data-app="app"]')!.click();
      expect(page.scope).toBe("app");
      expect(page.kindBar.querySelector('[data-app="app"]')!.getAttribute("aria-pressed")).toBe("true");
      page.kindBar.querySelector<HTMLButtonElement>('[data-app="app"]')!.click();
      expect(page.scope).toBe("");
    });

    it("does not list a root twice when the address asks for it", async () => {
      await startApps("?root=AppView");
      expect([...page.scopeSelect.options].filter((o) => o.value === "app")).toHaveLength(1);
      expect(page.scope).toBe("app");
    });

    it("fits the regions and their titles", async () => {
      await startApps();
      expect(page.cam.y).toBeGreaterThanOrEqual(0);
    });

    it("keeps the titles legible when zoomed out and at their size when zoomed in", async () => {
      await startApps();
      const scale = () => Number(/scale\(([\d.]+)\)/.exec(page.root.querySelector(".eg-region-label")!.getAttribute("transform")!)![1]);
      page.zoomAt(0.2, 0, 0);
      expect(scale()).toBeCloseTo(1.5);
      page.zoomAt(2, 0, 0);
      expect(scale()).toBe(1);
      page.zoomAt(0.02, 0, 0);
      expect(scale()).toBe(3);
    });

    it("leaves an app's package out of the leading regions when its root has none, and the box falls in No package", async () => {
      body = { ...withApps, nodes: withApps.nodes.map((n) => (n.id === "lonely" ? { id: n.id, kind: n.kind, name: n.name } : n)) };
      await startApps();
      const titles = [...page.root.querySelectorAll(".eg-region-title")].map((t) => t.textContent);
      expect(titles).toEqual(["@t/desktop-app", "@t/ui", "No package"]);
    });

    it("draws the packages but no chip when none of the apps is a view", async () => {
      await start("", { gallery: null, apps: [{ name: "Gone", root: "NoSuchView" }] });
      expect([...page.root.querySelectorAll(".eg-region-title")].map((t) => t.textContent)).toEqual([
        "@t/desktop-app",
        "@t/phone-app",
        "@t/ui",
        "No package",
      ]);
      expect(page.root.querySelector(".eg-chip")).toBeNull();
      page.select("badge");
      expect(details()).not.toContain("Used by");
    });

    it("draws no region when no box names a package", async () => {
      body = graph;
      await startApps();
      expect(page.root.querySelector(".eg-region")).toBeNull();
    });
  });

  describe("the palette", () => {
    const stubQuery = (matches: boolean) => {
      const listeners = new Set<() => void>();
      const query = {
        matches,
        addEventListener: (_: string, cb: () => void) => listeners.add(cb),
        removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
      };
      vi.stubGlobal("matchMedia", () => query);
      return {
        listeners,
        flip: (to: boolean) => {
          query.matches = to;
          listeners.forEach((cb) => cb());
        },
      };
    };
    const theme = () => document.documentElement.dataset.theme;

    it("follows the system by default, live, and has no picker or key of its own (GAL-23)", async () => {
      const system = stubQuery(true);
      await start();
      expect(theme()).toBe("dark");
      expect(page.root.querySelector("[data-theme-pick]")).toBeNull();
      key("d");
      expect(theme()).toBe("dark");
      system.flip(false);
      expect(theme()).toBe("light");
      page.dispose();
      expect(system.listeners.size).toBe(0);
    });

    it("is asked for in the address, which the system no longer moves, and ignores what is not a palette (GAL-23)", async () => {
      const system = stubQuery(false);
      await start("?theme=dark");
      expect(theme()).toBe("dark");
      expect(system.listeners.size).toBe(0);
      system.flip(true);
      system.flip(false);
      expect(theme()).toBe("dark");
      page.dispose();
      await start("?theme=sepia");
      expect(theme()).toBe("light");
    });

    it("is restyled by a host's stylesheet, in either palette (GAL-22)", async () => {
      stubQuery(false);
      await start();
      const host = document.createElement("style");
      host.textContent = `.eg-graph { --eg-surface: rgb(1, 2, 3); } :root[data-theme="dark"] .eg-graph { --eg-surface: rgb(4, 5, 6); }`;
      document.head.append(host);
      const bar = () => getComputedStyle(page.root.querySelector(".eg-toolbar")!).backgroundColor;
      expect(bar()).toBe("rgb(1, 2, 3)");
      document.documentElement.dataset.theme = "dark";
      expect(bar()).toBe("rgb(4, 5, 6)");
      host.remove();
    });
  });

  describe("stories", () => {
    const withStories: GraphData = {
      ...graph,
      storiesKnown: true,
      nodes: graph.nodes.map((n) =>
        n.id === "app"
          ? { ...n, stories: [{ title: "Screens/App", name: "Default", url: "/desktop/?story=Screens%2FApp%2FDefault" }] }
          : n.id === "badge"
            ? {
                ...n,
                stories: Array.from({ length: 7 }, (_, i) => ({
                  title: "Components/Parts",
                  name: `Badge${i}`,
                  url: `/shared/?story=B${i}`,
                })),
              }
            : n.id === "row"
              ? { ...n, stories: [] }
              : n,
      ),
    };

    it("lists the stories that draw a box, each a link that opens it", async () => {
      body = withStories;
      await start();
      page.select("app");
      const links = [...page.details.querySelectorAll<HTMLAnchorElement>(".eg-stories a")];
      expect(page.details.querySelector(".eg-stories")!.textContent).toBe("Stories:Screens/App / Default");
      expect(links.map((a) => a.getAttribute("href"))).toEqual(["/desktop/?story=Screens%2FApp%2FDefault"]);
    });

    it("shows the first few of many and a button for the rest", async () => {
      body = withStories;
      await start();
      page.select("badge");
      expect(page.details.querySelectorAll(".eg-stories a")).toHaveLength(5);
      page.details.querySelector<HTMLButtonElement>(".eg-stories button")!.click();
      expect(page.details.querySelectorAll(".eg-stories a")).toHaveLength(7);
      expect(page.details.querySelector(".eg-stories button")).toBeNull();
    });

    it("says a view or element has none, but not for what is not drawn", async () => {
      body = withStories;
      await start();
      page.select("row");
      expect(page.details.querySelector(".eg-no-story")!.textContent).toBe("Stories: none");
      page.select("Impl");
      expect(page.details.querySelector(".eg-stories")).toBeNull();
    });

    it("says nothing of stories when the graph does not know them", async () => {
      await start();
      page.select("app");
      expect(page.details.querySelector(".eg-stories")).toBeNull();
      page.select("lonely");
      expect(page.details.querySelector(".eg-stories")).toBeNull();
    });

    it("says none for a view whose data carries no list at all", async () => {
      body = withStories;
      await start();
      page.select("lonely");
      expect(page.details.querySelector(".eg-no-story")!.textContent).toBe("Stories: none");
    });
  });

  describe("history (GAL-26)", () => {
    const selected = () => new URLSearchParams(location.search).get("select");
    const popped = async (go: () => void) => {
      const done = new Promise((r) => addEventListener("popstate", r, { once: true }));
      go();
      await done;
    };
    /** The camera has stopped on a box: its middle is the viewport's. */
    const settled = (id: string) =>
      vi.waitFor(
        () => {
          const view = page.viewport.getBoundingClientRect();
          const at = centre(node(id));
          expect(Math.abs(at.clientX - (view.left + view.width / 2))).toBeLessThan(2);
          expect(Math.abs(at.clientY - (view.top + view.height / 2))).toBeLessThan(2);
        },
        { timeout: 2000 },
      );

    it("adds an entry for each change of the selection, and none for a repeat or for typing", async () => {
      await start();
      const before = history.length;
      click(node("app"));
      click(node("app"));
      page.select("row");
      page.search.value = "ro";
      page.search.dispatchEvent(new Event("input"));
      expect(history.length).toBe(before + 2);
      expect(selected()).toBe("row");
    });

    it("walks Back and Forward through the selections in order, clearing included, flying to each box", async () => {
      await start();
      click(node("app"));
      page.details.querySelector<HTMLButtonElement>('.eg-link[data-id="row"]')!.click();
      page.select("badge", true);
      key("Escape");
      expect(selected()).toBeNull();
      await popped(() => history.back());
      expect(page.selected).toBe("badge");
      expect(selected()).toBe("badge");
      await settled("badge");
      await popped(() => history.back());
      expect(page.selected).toBe("row");
      await settled("row");
      await popped(() => history.back());
      expect(page.selected).toBe("app");
      await settled("app");
      await popped(() => history.forward());
      expect(page.selected).toBe("row");
      await popped(() => history.forward());
      expect(page.selected).toBe("badge");
      await settled("badge");
      await popped(() => history.forward());
      expect(page.selected).toBeNull();
      expect(page.details.textContent).toBe("");
    });

    it("moves the camera by flying, not at once, and a wheel turn stops the flight", async () => {
      await start();
      click(node("app"));
      page.select("badge");
      const from = { ...page.cam };
      await popped(() => history.back());
      expect(page.flight).not.toBe(0);
      await vi.waitFor(() => expect(page.cam).not.toEqual(from));
      expect(page.flight).not.toBe(0);
      wheel({ deltaY: 1 });
      expect(page.flight).toBe(0);
      const stopped = { ...page.cam };
      await new Promise((r) => setTimeout(r, 450));
      expect(page.cam).toEqual(stopped);
    });

    it("ends the flight on the box, and ignores a Back that comes before the graph has loaded", async () => {
      await start();
      click(node("app"));
      page.select("badge");
      await popped(() => history.back());
      await vi.waitFor(() => expect(page.flight).toBe(0), { timeout: 2000 });
      await settled("app");
      page.dispose();
      body = () => new Promise<Response>(() => {}) as never;
      page = startGraph({ data: "/graph.json", gallery: null }, { on: () => {} });
      dispatchEvent(new PopStateEvent("popstate"));
      expect(page.selected).toBeNull();
    });

    it("lands at once when the system asks for less motion", async () => {
      const real = matchMedia;
      vi.stubGlobal("matchMedia", (q: string) => (q.includes("reduced-motion") ? { matches: true } : real(q)));
      await start();
      click(node("app"));
      page.select("badge");
      await popped(() => history.back());
      expect(page.flight).toBe(0);
      const view = page.viewport.getBoundingClientRect();
      expect(Math.abs(centre(node("app")).clientX - (view.left + view.width / 2))).toBeLessThan(2);
    });

    it("restores the search and the scope an entry was made under, and reopens on the entry after a reload (GAL-20)", async () => {
      await start("?root=RowView&select=badge&q=ba");
      history.pushState(null, "", `${location.pathname}?select=app`);
      page.setScope("", false, "app");
      expect(page.scope).toBe("");
      await popped(() => history.back());
      expect(page.scope).toBe("row");
      expect(page.selected).toBe("badge");
      expect(page.search.value).toBe("ba");
      page.dispose();
      await start(location.search);
      expect(page.selected).toBe("badge");
      expect(page.scope).toBe("row");
    });

    it("makes picking another scope a step when a box was selected, so Back brings the box and its scope back", async () => {
      await start();
      const pick = (scope: string) => {
        page.scopeSelect.value = scope;
        page.scopeSelect.dispatchEvent(new Event("change"));
      };
      pick("lonely");
      pick("");
      click(node("app"));
      pick("lonely");
      expect(page.selected).toBeNull();
      await popped(() => history.back());
      expect(page.scope).toBe("");
      expect(page.selected).toBe("app");
    });

    it("shows all of the graph when Back lands on another scope with nothing selected", async () => {
      await start("?root=LonelyView");
      history.pushState(null, "", `${location.pathname}?select=app`);
      page.setScope("", false, "app");
      page.cam = { x: 5000, y: 5000, k: 1 };
      await popped(() => history.back());
      expect(page.scope).toBe("lonely");
      expect(page.selected).toBeNull();
      expect([...page.nodeEls.keys()]).toEqual(["lonely"]);
      const view = page.viewport.getBoundingClientRect();
      const r = node("lonely").getBoundingClientRect();
      expect(r.left).toBeGreaterThanOrEqual(view.left);
      expect(r.right).toBeLessThanOrEqual(view.right);
    });

    it("lets go of the window's popstate when it is disposed", async () => {
      await start();
      click(node("app"));
      page.select("row");
      page.dispose();
      await popped(() => history.back());
      expect(page.flight).toBe(0);
    });
  });

  describe("the dot grid (GAL-24)", () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const grid = () => page.viewport.querySelector<HTMLCanvasElement>("canvas.eg-grid")!;
    const pixels = () => {
      const c = grid();
      return c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    };
    /** The colours of the pixels drawn on the grid. */
    const inked = () => {
      const data = pixels();
      const found = new Set<string>();
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200) found.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
      return found;
    };
    const dots = async () => {
      await frame();
      const data = pixels();
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
      return n;
    };

    it("is drawn behind the world in the dot colour", async () => {
      await start();
      page.root.style.setProperty("--eg-dot", "rgb(255, 0, 0)");
      // The palette flips: the grid reads its colour again at once.
      document.documentElement.dataset.theme = "dark";
      await vi.waitFor(() => expect(inked()).toContain("255,0,0"));
      expect(page.viewport.firstElementChild).toBe(grid());
    });

    it("moves with a pan and spreads with a zoom", async () => {
      await start();
      expect(await dots()).toBeGreaterThan(0);
      page.cam.x += 5;
      page.applyCamera();
      expect(await dots()).toBeGreaterThan(0);
      page.zoomAt(2, 100, 100);
      expect(await dots()).toBeGreaterThan(0);
      // Zoomed to where the coarsest level has too few dots for a tile: those are drawn one by one.
      page.zoomAt(1.5, 100, 100);
      expect(await dots()).toBeGreaterThan(0);
    });

    it("keeps its one-dot tiles in check over a long zoom", async () => {
      await start();
      for (let i = 0; i < 120; i++) {
        page.zoomBy(i % 2 ? 1.013 : 1.017);
        await frame();
      }
      expect(await dots()).toBeGreaterThan(0);
    });

    it("draws again when the window is resized, and skips a flip that changes nothing", async () => {
      await start();
      await frame();
      grid().getContext("2d")!.clearRect(0, 0, grid().width, grid().height);
      dispatchEvent(new Event("resize"));
      await vi.waitFor(async () => expect(await dots()).toBeGreaterThan(0));
      document.documentElement.setAttribute("data-other", "1");
      await frame();
      document.documentElement.removeAttribute("data-other");
    });

    it("takes a flip of the palette while a frame is waiting, and goes when the page does", async () => {
      await start();
      page.zoomBy(1.1);
      page.root.style.setProperty("--eg-dot", "rgb(1, 2, 3)");
      document.documentElement.dataset.theme = "dark";
      // The observer takes it at once, with a frame still waiting.
      await Promise.resolve();
      expect(page.root.style.getPropertyValue("--eg-dot")).toBe("rgb(1, 2, 3)");
      page.zoomBy(1.1);
      page.dispose();
      expect(page.viewport.querySelector("canvas.eg-grid")).toBeNull();
    });
  });

  it("stops listening to the keys once disposed", async () => {
    await start();
    const { k } = page.cam;
    page.dispose();
    key("+");
    expect(page.cam.k).toBe(k);
  });

  it("starts without the Vite client, and with a style once", async () => {
    await start();
    const second = startGraph({ data: "/graph.json", gallery: null });
    expect(document.querySelectorAll("#earkeep-graph-style")).toHaveLength(1);
    second.dispose();
  });
});
