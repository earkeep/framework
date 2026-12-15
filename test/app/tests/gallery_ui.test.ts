/**
 * The gallery UI (src/gallery_ui.ts) driven in this test's page. Layout, hit testing and pointer
 * input need a real browser, so the canvas tests run only in the browser project; test/build/gallery.test.ts
 * covers the same UI end to end through the Vite plugin.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { flush } from "@earkeep/framework";
import type { Meta } from "@earkeep/framework/gallery";
import { __ekStories, type StoriesEntry } from "../../../src/internal.ts";
import { layoutRows, startGallery, type Annotation } from "../../../src/gallery_ui.ts";
import * as todoList from "../src/todos/todo_list.stories";
import * as todoItem from "../src/todos/todo_item.stories";
import * as tagChip from "../src/ui/tag_chip.stories";
import { TagChip } from "../src/ui/tag_chip";

const inBrowser = !navigator.userAgent.includes("HappyDOM");

const entry = (file: string, module: Record<string, unknown>, order = Object.keys(module)): StoriesEntry => ({ file, module, order });
const meta = (extra: Partial<Meta<typeof TagChip>> = {}) => ({ title: "Loose", component: TagChip, ...extra });

describe("rows of a canvas", () => {
  it("puts every story in one row when there are no rows, variants after their base", () => {
    const mod = { default: meta(), A: { props: {} }, B: { props: {}, variantOf: "A" }, C: { props: {} } };
    expect(layoutRows(entry("x", mod))).toEqual([
      {
        label: "",
        items: [
          { base: "A", variants: ["B"] },
          { base: "C", variants: [] },
        ],
      },
    ]);
  });

  it("follows meta.order, puts unlisted stories in Other, and orphaned variants last (GAL-8)", () => {
    const mod = {
      default: meta({ rows: { First: ["C", "Missing"], Second: ["A"] }, order: ["D", "C"] }),
      A: { props: {} },
      B: { props: {}, variantOf: "A" },
      // A variant of a variant: its base is never shown as a base.
      Z: { props: {}, variantOf: "B" },
      C: { props: {} },
      D: { props: {} },
      E: { props: {}, variantOf: "Missing" },
      notAStory: 1,
    };
    expect(layoutRows(entry("x", mod))).toEqual([
      { label: "First", items: [{ base: "C", variants: [] }] },
      { label: "Second", items: [{ base: "A", variants: ["B"] }] },
      {
        label: "Other",
        items: [
          { base: "D", variants: [] },
          { base: "E", variants: [] },
        ],
      },
      { label: "Other", items: [{ base: "Z", variants: [] }] },
    ]);
  });
});

describe.runIf(inBrowser)("the gallery", () => {
  const originalUrl = location.href;
  const route = location.pathname;
  let gallery: ReturnType<typeof startGallery>;
  let saved: Annotation[] = [];
  let failNextPost = false;
  let failGet: "status" | "throw" | null = null;
  const requests: string[] = [];
  const hot = new Map<string, () => void>();

  const loose = {
    default: meta({ order: ["Sized"] }),
    Sized: { props: { label: "sized" }, frameSize: { width: 200, height: 80 } },
    Page: { props: { label: "page" }, layout: "page", pageWidth: 500 },
    Full: { props: { label: "full" }, layout: "fullscreen" },
    Wide: { props: { label: "wide" }, layout: "page" },
    Broken: {
      props: { label: "broken" },
      play: () => {
        throw new Error("story broke");
      },
    },
  };
  const entries = () => [
    entry("src/todos/todo_list.stories.ts", todoList, ["default", "Empty", "Loading", "WithItems", "WithItemsCompact", "FromApi"]),
    entry("src/todos/todo_item.stories.ts", todoItem, ["default", "Default", "Done"]),
    entry("src/ui/tag_chip.stories.ts", tagChip, ["default", "Plain", "Removable"]),
    entry("src/Loose.stories.ts", loose),
    entry("src/NoMeta.stories.ts", { Lonely: { props: {} } }),
  ];

  const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 0));
      await flush();
    }
  };
  const key = (k: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, composed: true, cancelable: true, ...init }));
  const center = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  };
  const pointer = (target: Element, type: string, init: PointerEventInit = {}) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, ...init }));
  const zoom = () => $(".ek-zoom").textContent;
  const transform = () => $(".ek-world").style.transform;
  const frame = (story: string) => $(`.ek-frame[data-story="${story}"]`);

  async function open(query: string) {
    delete document.documentElement.dataset.earkeepCanvas;
    delete document.documentElement.dataset.earkeepStory;
    history.replaceState(null, "", route + query);
    await gallery.show();
    await settle();
  }

  beforeAll(async () => {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      requests.push(`${method} ${url}`);
      if (method === "GET") {
        if (failGet === "throw") throw new TypeError("offline");
        if (failGet === "status") return new Response("nope", { status: 500 });
        return Response.json(saved);
      }
      if (method === "POST") {
        if (failNextPost) {
          failNextPost = false;
          return new Response("disk full", { status: 500 });
        }
        const body = JSON.parse(String(init.body));
        saved.push({ ...body, id: `a${saved.length + 1}`, created: "now" });
        return new Response(null, { status: 201 });
      }
      const id = decodeURIComponent(url.split("/").pop()!);
      saved = saved.filter((a) => a.id !== id);
      return new Response(null, { status: 204 });
    });
    __ekStories(entries());
    history.replaceState(null, "", route);
    gallery = startGallery(
      { route, picks: { theme: ["light", "dark"], density: ["cozy"] }, annotations: true },
      { on: (event, cb) => hot.set(event, cb) },
    );
    await settle();
  });

  afterAll(() => {
    gallery.unmount();
    gallery.root.remove();
    vi.unstubAllGlobals();
    history.replaceState(null, "", originalUrl);
  });

  describe("the index", () => {
    it("lists canvases grouped by the first segment of the title, skipping modules without meta", async () => {
      await open("");
      expect(document.title).toBe("Gallery");
      expect($$(".ek-index h2").map((h) => h.textContent)).toEqual(["Components", "Other", "UI"]);
      expect($$(".ek-index a").map((a) => a.firstChild!.textContent)).toEqual(["Todo item", "Todo list", "Loose", "Tag chip"]);
      expect($$(".ek-index small")[1].textContent).toBe("5 stories");
    });

    it("says so when there are no stories", async () => {
      __ekStories([]);
      await settle();
      expect($(".ek-index p").textContent).toContain("No stories yet");
      __ekStories(entries());
      await settle();
    });

    it("opens a canvas from a link, and goes back with popstate", async () => {
      await open("");
      $$(".ek-index a")[1].click();
      await vi.waitFor(() => expect(document.documentElement.dataset.earkeepCanvas).toBe("ready"));
      expect(new URLSearchParams(location.search).get("canvas")).toBe("Components/Todo list");
      history.replaceState(null, "", route);
      dispatchEvent(new PopStateEvent("popstate"));
      await settle();
      expect($(".ek-index h1").textContent).toBe("Gallery");
    });

    it("reports a canvas that does not exist", async () => {
      await open("?canvas=Nope");
      expect($(".ek-index p").textContent).toContain('No canvas called "Nope"');
    });
  });

  describe("a single story", () => {
    it("renders alone, with the picks on the document", async () => {
      await open("?story=Components/Todo list/WithItems&theme=dark&density=bogus");
      expect(document.documentElement.dataset.earkeepStory).toBe("ready");
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.dataset.density).toBe("cozy");
      expect($(".ek-alone").textContent).toContain("Buy milk");
      expect(gallery.root.hasAttribute("data-ek-dark")).toBe(true);
    });

    it("fills the window for a fullscreen story", async () => {
      await open("?story=Loose/Full");
      expect($(".ek-alone").style.width).toBe("100vw");
    });

    it("reports a missing story, a missing canvas, and a story that throws", async () => {
      await open("?story=Components/Todo list/Nope");
      expect($(".ek-error").textContent).toBe('No story "Nope" in "Components/Todo list".');
      expect(document.documentElement.dataset.earkeepStory).toBe("error");
      await open("?story=Nowhere/Nope");
      expect(document.documentElement.dataset.earkeepStory).toBe("error");
      await open("?story=Loose/Broken");
      expect($(".ek-alone .ek-error").textContent).toContain("story broke");
      expect(document.documentElement.dataset.earkeepStory).toBe("error");
    });

    it("drops a story that finished mounting after the page moved on", async () => {
      history.replaceState(null, "", `${route}?story=Components/Todo list/FromApi`);
      const first = gallery.show();
      history.replaceState(null, "", `${route}?story=Components/Todo list/Empty`);
      const second = gallery.show();
      await Promise.all([first, second]);
      await settle();
      expect(gallery.mounted.map((m) => m.name)).toEqual(["Empty"]);
    });
  });

  describe("a canvas", () => {
    it("lays out rows, versions, frame sizes and errors (GAL-9)", async () => {
      await open("?canvas=Loose");
      expect(document.title).toBe("Loose · Gallery");
      expect(frame("Sized").querySelector<HTMLElement>(".ek-frame-body")!.style.width).toBe("200px");
      expect(frame("Sized").querySelector(".ek-frame-body")!.hasAttribute("data-fixed-size")).toBe(true);
      expect(frame("Page").querySelector<HTMLElement>(".ek-frame-body")!.style.width).toBe("500px");
      expect(frame("Wide").querySelector<HTMLElement>(".ek-frame-body")!.style.width).toBe("1280px");
      expect(frame("Full").querySelector<HTMLElement>(".ek-frame-body")!.style.width).toBe(`${innerWidth}px`);
      await vi.waitFor(() => expect(frame("Broken").querySelector(".ek-error")?.textContent).toContain("story broke"));

      await open("?canvas=Components/Todo list");
      expect($$(".ek-row-label").map((l) => l.textContent)).toEqual(["States", "Data"]);
      expect($(".ek-versions .ek-chip").textContent).toBe("compact");
      expect(frame("WithItems").textContent).toContain("Buy milk");
      await vi.waitFor(() => expect(frame("FromApi").textContent).toContain("From the fake API"));
    });

    it("steps between canvases with the buttons and [ ]", async () => {
      await open("?canvas=Components/Todo item");
      expect($<HTMLButtonElement>('[aria-label="Previous canvas"]').disabled).toBe(true);
      $<HTMLButtonElement>('[aria-label="Next canvas"]').click();
      await vi.waitFor(() => expect($(".ek-title").textContent).toBe("Components/Todo list"));
      $<HTMLButtonElement>('[aria-label="Previous canvas"]').click();
      await vi.waitFor(() => expect($(".ek-title").textContent).toBe("Components/Todo item"));
      key("]");
      await vi.waitFor(() => expect($(".ek-title").textContent).toBe("Components/Todo list"));
      key("[");
      await vi.waitFor(() => expect($(".ek-title").textContent).toBe("Components/Todo item"));
      key("[");
      await settle();
      expect($(".ek-title").textContent).toBe("Components/Todo item");

      await open("?canvas=UI/Tag chip");
      expect($<HTMLButtonElement>('[aria-label="Next canvas"]').disabled).toBe(true);
      $(".ek-toolbar a").click();
      await settle();
      expect($(".ek-index h1").textContent).toBe("Gallery");
    });

    it("zooms with Ctrl + wheel and the keys, and pans with the wheel and by dragging", async () => {
      await open("?canvas=Components/Todo list");
      const viewport = $(".ek-viewport");
      key("0");
      expect(zoom()).toBe("100%");
      expect(transform()).toBe("translate(0px, 0px) scale(1)");
      viewport.dispatchEvent(
        new WheelEvent("wheel", { deltaY: -50, ctrlKey: true, clientX: 100, clientY: 100, bubbles: true, cancelable: true }),
      );
      expect(zoom()).toBe("165%");
      viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: 1000, metaKey: true, bubbles: true, cancelable: true }));
      expect(zoom()).toBe("10%");
      key("0");
      viewport.dispatchEvent(new WheelEvent("wheel", { deltaX: 10, deltaY: 20, bubbles: true, cancelable: true }));
      expect(transform()).toBe("translate(-10px, -20px) scale(1)");
      viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: 30, shiftKey: true, bubbles: true, cancelable: true }));
      expect(transform()).toBe("translate(-40px, -20px) scale(1)");

      key("0");
      pointer(viewport, "pointerdown", { clientX: 10, clientY: 10 });
      pointer(viewport, "pointermove", { clientX: 30, clientY: 50 });
      expect(transform()).toBe("translate(20px, 40px) scale(1)");
      pointer(viewport, "pointerup");
      pointer(viewport, "pointermove", { clientX: 90, clientY: 90 });
      expect(transform()).toBe("translate(20px, 40px) scale(1)");

      // Pressing on a story's content does not drag.
      pointer(frame("Empty").querySelector(".ek-frame-body")!, "pointerdown", { clientX: 0, clientY: 0 });
      pointer(viewport, "pointermove", { clientX: 500, clientY: 500 });
      expect(transform()).toBe("translate(20px, 40px) scale(1)");

      key("1");
      expect(zoom()).not.toBe("100%");
      // Keys with modifiers, and keys typed into a field, are left alone.
      key("0", { ctrlKey: true });
      expect(zoom()).not.toBe("100%");
      const field = frame("Empty").querySelector("input")!;
      key("0", {}, field);
      expect(zoom()).not.toBe("100%");
      key("x");
    });

    it("lets input reach a frame only after a double-click, until Esc or a press outside", async () => {
      await open("?canvas=Components/Todo list");
      const fig = frame("Empty");
      const shield = fig.querySelector(".ek-shield")!;
      shield.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(fig.classList.contains("ek-active")).toBe(true);
      // While inside, the wheel scrolls the story, and keys go to it.
      const before = transform();
      fig.querySelector(".ek-frame-body")!.dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true }));
      expect(transform()).toBe(before);
      key("0");
      expect(transform()).toBe(before);
      key("Escape");
      expect(fig.classList.contains("ek-active")).toBe(false);

      shield.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      pointer($(".ek-viewport"), "pointerdown");
      pointer($(".ek-viewport"), "pointerup");
      expect(fig.classList.contains("ek-active")).toBe(false);
      // Moving into another frame leaves the first.
      shield.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      frame("Loading")
        .querySelector(".ek-shield")!
        .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(fig.classList.contains("ek-active")).toBe(false);
      expect(frame("Loading").classList.contains("ek-active")).toBe(true);
      key("Escape");
    });

    it("flips the theme with D and the select, on every frame and in the URL", async () => {
      await open("?canvas=Components/Todo list");
      key("d");
      expect(new URLSearchParams(location.search).get("theme")).toBe("dark");
      expect(frame("Empty").querySelector<HTMLElement>(".ek-frame-body")!.dataset.theme).toBe("dark");
      expect($<HTMLSelectElement>('select[data-pick="theme"]').value).toBe("dark");
      const select = $<HTMLSelectElement>('select[data-pick="theme"]');
      select.value = "light";
      select.dispatchEvent(new Event("change"));
      expect(gallery.root.hasAttribute("data-ek-dark")).toBe(false);
      const picks = gallery.config.picks;
      gallery.config.picks = { density: ["cozy"] };
      key("d");
      gallery.config.picks = picks;
      expect(new URLSearchParams(location.search).get("theme")).toBe("light");
    });

    it("shows the shortcuts with ? and the button, and closes them with Esc or a click", async () => {
      await open("?canvas=Components/Todo list");
      key("?");
      expect($('[aria-label="Shortcuts"]').textContent).toContain("Fit the canvas");
      key("Escape");
      expect(document.querySelector(".ek-help")).toBeNull();
      $<HTMLButtonElement>('.ek-toolbar button[title="Shortcuts (?)"]').click();
      $(".ek-help").click();
      expect(document.querySelector(".ek-help")).toBeNull();
    });

    it("keeps the view when the stories change, and shows the index when the canvas goes away", async () => {
      await open("?canvas=Components/Todo list");
      key("0");
      $(".ek-viewport").dispatchEvent(new WheelEvent("wheel", { deltaX: 15, deltaY: 0, bubbles: true, cancelable: true }));
      __ekStories(entries());
      await vi.waitFor(() => expect(frame("Empty")).toBeTruthy());
      expect(transform()).toBe("translate(-15px, 0px) scale(1)");
      __ekStories(entries().slice(1));
      await settle();
      expect($(".ek-index p").textContent).toContain('No canvas called "Components/Todo list"');
      __ekStories(entries());
      await settle();
      // Without a canvas, a change shows the page again.
      expect(frame("Empty")).toBeTruthy();
    });

    it("moves dialogs opened with showModal() into their frame", async () => {
      await open("?canvas=Components/Todo list");
      const inFrame = document.createElement("dialog");
      frame("Empty").querySelector(".ek-frame-body")!.append(inFrame);
      inFrame.showModal();
      expect(inFrame.hasAttribute("data-earkeep-modal")).toBe(true);
      expect(inFrame.style.position).toBe("fixed");
      inFrame.close();
      await vi.waitFor(() => expect(inFrame.hasAttribute("data-earkeep-modal")).toBe(false));
      expect(inFrame.style.position).toBe("");
      const outside = document.createElement("dialog");
      document.body.append(outside);
      outside.showModal();
      expect(outside.matches(":modal")).toBe(true);
      outside.close();
      outside.remove();
    });
  });

  describe("annotations", () => {
    async function commentOn(story: string, selector: string) {
      const fig = frame(story);
      const target = fig.querySelector(selector)!;
      const shield = fig.querySelector(".ek-shield")!;
      const at = center(target);
      pointer(shield, "pointermove", at);
      shield.dispatchEvent(new MouseEvent("click", { bubbles: true, ...at }));
      return target;
    }

    it("highlights the element under the pointer in comment mode only", async () => {
      saved = [];
      await open("?canvas=Components/Todo list");
      key("1");
      const fig = frame("WithItems");
      const shield = fig.querySelector(".ek-shield")!;
      const at = center(fig.querySelector("x-todo-item")!);
      pointer(shield, "pointermove", at);
      expect(gallery.highlight.style.display).not.toBe("block");
      shield.dispatchEvent(new MouseEvent("click", { bubbles: true, ...at }));
      expect(document.querySelector(".ek-card")).toBeNull();

      key("c");
      expect($('.ek-toolbar [data-mode="comment"]').getAttribute("aria-pressed")).toBe("true");
      pointer(shield, "pointermove", at);
      expect(gallery.highlight.style.display).toBe("block");
      pointer(shield, "pointerleave");
      expect(gallery.highlight.style.display).toBe("none");
      // The caption is not part of the story.
      pointer(shield, "pointermove", center(fig.querySelector("figcaption")!));
      // Outside the frame's story there is nothing to pick.
      pointer(shield, "pointermove", { clientX: 1, clientY: 1 });
      expect(gallery.highlight.style.display).toBe("none");
      // Double-clicking does not enter a frame, and pressing on a frame does not drag.
      shield.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(fig.classList.contains("ek-active")).toBe(false);
      const before = transform();
      pointer(shield, "pointerdown", { clientX: 5, clientY: 5 });
      pointer(shield, "pointermove", { clientX: 50, clientY: 50 });
      expect(transform()).toBe(before);
      $<HTMLButtonElement>('.ek-toolbar [data-mode="move"]').click();
      expect(gallery.mode).toBe("move");
      $<HTMLButtonElement>('.ek-toolbar [data-mode="comment"]').click();
      expect(gallery.mode).toBe("comment");
    });

    it("saves a comment with the proposed text, shows its pin, and resolves it", async () => {
      const target = await commentOn("WithItems", "x-todo-item .title");
      const card = $('[aria-label="New annotation"]');
      expect(card.querySelector(".ek-card-title")!.textContent).toBe("x-todo-item › span.title");
      const feedback = card.querySelector<HTMLTextAreaElement>(".ek-feedback")!;
      const textArea = card.querySelector<HTMLTextAreaElement>(".ek-text")!;
      expect(textArea.value).toBe(target.textContent!.replace(/\s+/g, " ").trim());

      // Nothing to save yet.
      card.querySelector<HTMLButtonElement>(".ek-primary")!.click();
      await settle();
      expect(requests.filter((r) => r.startsWith("POST"))).toEqual([]);

      textArea.value = "Get oat milk";
      feedback.value = "  Clearer wording  ";
      failNextPost = true;
      card.querySelector<HTMLButtonElement>(".ek-primary")!.click();
      await vi.waitFor(() => expect(card.querySelector(".ek-error")?.textContent).toBe("Could not save: 500 disk full"));
      card.querySelector<HTMLButtonElement>(".ek-primary")!.click();
      await vi.waitFor(() => expect(document.querySelector(".ek-pin")).toBeTruthy());
      expect(document.querySelector(".ek-card")).toBeNull();

      const [a] = saved;
      expect(a).toMatchObject({
        canvas: "Components/Todo list",
        story: "WithItems",
        file: "src/todos/todo_list.stories.ts",
        shownAs: { theme: "light", density: "cozy" },
        element: "span.title",
        proposedText: "Get oat milk",
        feedback: "Clearer wording",
      });
      expect(a.component[0]).toBe("x-todo-item");
      expect(a.path).toMatch(/^x-todo-list > ul > li:nth-child\(1\) > x-todo-item > .*span\.title$/);
      expect(a.target.steps.length).toBeGreaterThan(0);

      const pin = $(".ek-pin");
      expect(pin.title).toBe("Clearer wording");
      pointer(pin, "pointerdown");
      pin.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 2000, clientY: 2000 }));
      const existing = $('[aria-label="Annotation"]');
      expect(existing.textContent).toContain("Proposed text: “Get oat milk”");
      expect(existing.textContent).toContain(`.earkeep/${a.id}.md · shown as theme=light, density=cozy`);
      existing.querySelector<HTMLButtonElement>(".ek-primary")!.click();
      expect(document.querySelector(".ek-card")).toBeNull();

      pin.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      [...$('[aria-label="Annotation"]').querySelectorAll("button")].find((b) => b.textContent === "Resolve")!.click();
      await vi.waitFor(() => expect(document.querySelector(".ek-pin")).toBeNull());
      expect(requests).toContain(`DELETE /__earkeep/annotations/${a.id}`);
    });

    it("saves feedback without text, cancels, and closes a card with Esc", async () => {
      // An element without text has no text field.
      const fig = frame("Empty");
      const input = fig.querySelector("input")!;
      await commentOn("Empty", "input");
      const card = $('[aria-label="New annotation"]');
      expect(card.querySelector(".ek-text")).toBeNull();
      expect(card.querySelector(".ek-card-title")!.textContent).toContain(input.localName);
      [...card.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click();
      expect(document.querySelector(".ek-card")).toBeNull();

      await commentOn("Empty", "input");
      key("Escape");
      expect(document.querySelector(".ek-card")).toBeNull();

      await commentOn("Empty", "input");
      $<HTMLTextAreaElement>(".ek-feedback").value = "Wider";
      $<HTMLButtonElement>(".ek-card .ek-primary").click();
      await vi.waitFor(() => expect(document.querySelectorAll(".ek-pin")).toHaveLength(1));
      expect(saved.at(-1)).not.toHaveProperty("proposedText");
      // Element-less titles for annotations outside components.
      const plain = { ...saved.at(-1)!, component: [], shownAs: {}, id: "plain" };
      gallery.openExistingCard(plain, 10, 10);
      expect($(".ek-card-title").textContent).toBe(plain.element);
      expect($(".ek-card small").textContent).toContain("shown as default");
      gallery.closeCard();
    });

    it("places pins on their element, at the saved point when the element is gone, and only on this canvas", async () => {
      const base = saved.at(-1)!;
      saved = [
        { ...base, id: "here" },
        { ...base, id: "gone", target: { steps: [99, 99], point: { x: 7, y: 9 } } },
        { ...base, id: "shadow", target: { steps: [0, "s", 99], point: { x: 1, y: 1 } } },
        // A path that ends on text, not an element: placed at its saved point too.
        { ...base, id: "text", target: { steps: [...base.target.steps, 0], point: { x: 2, y: 3 } } },
        { ...base, id: "elsewhere", canvas: "UI/Tag chip" },
        { ...base, id: "unmounted", story: "Nope" },
      ];
      await gallery.loadAnnotations();
      const pins = $$(".ek-pin").map((p) => p.dataset.annotation);
      expect(pins).toEqual(["here", "gone", "shadow", "text"]);
      const body = frame("Empty").querySelector<HTMLElement>(".ek-frame-body")!;
      expect($('.ek-pin[data-annotation="gone"]').style.left).toBe(`${7 + body.offsetLeft}px`);
      dispatchEvent(new Event("resize"));
      expect($$(".ek-pin")).toHaveLength(4);
    });

    it("treats a failing annotations API as no annotations, and does nothing when annotations are off", async () => {
      failGet = "status";
      await gallery.loadAnnotations();
      expect($$(".ek-pin")).toHaveLength(0);
      failGet = "throw";
      await gallery.loadAnnotations();
      expect(gallery.annotations).toEqual([]);
      failGet = null;

      gallery.config.annotations = false;
      await open("?canvas=Components/Todo list");
      expect($$('.ek-toolbar [data-mode="comment"]')).toHaveLength(0);
      key("v");
      key("c");
      expect(gallery.mode).toBe("move");
      gallery.config.annotations = true;
      gallery.renderPins();
    });

    it("reloads the pins when the plugin reports changed annotation files (GAL-15)", async () => {
      await open("?canvas=Components/Todo list");
      saved = [];
      await gallery.loadAnnotations();
      expect(document.querySelectorAll(".ek-pin")).toHaveLength(0);
      saved = [
        {
          id: "fromdisk",
          canvas: "Components/Todo list",
          story: "Empty",
          file: "",
          target: { steps: [], point: { x: 1, y: 1 } },
          shownAs: {},
          component: [],
          element: "div",
          path: "",
          text: "",
          feedback: "Edited on disk",
          created: "now",
        },
      ];
      hot.get("earkeep:annotations")!();
      await vi.waitFor(() => expect(document.querySelector(".ek-pin")?.getAttribute("title")).toBe("Edited on disk"));
    });

    it("renders no pins without a canvas", async () => {
      await open("");
      gallery.renderPins();
      expect($$(".ek-pin")).toHaveLength(0);
      key("1");
    });
  });
});
