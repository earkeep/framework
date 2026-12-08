/**
 * Gallery UI edges that gallery_ui.test.ts does not reach: annotating inside shadow roots,
 * targets that vanish before saving, and calls made before a canvas is shown. Browser only.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { __ekStories } from "../../../src/internal.ts";
import { startGallery } from "../../../src/gallery_ui.ts";
import { ShadowBadge } from "../src/components/shadow_badge";

const inBrowser = !navigator.userAgent.includes("HappyDOM");

describe.runIf(inBrowser)("gallery edges", () => {
  const originalUrl = location.href;
  const route = location.pathname;
  const posted: { target: { steps: (number | "s")[] } }[] = [];
  let gallery: ReturnType<typeof startGallery>;

  const stories = {
    default: { title: "Edge/Shadow", component: ShadowBadge },
    Badge: { props: { text: "shadowed" } },
    Padded: { props: { text: "padded" }, play: (el: HTMLElement) => void (el.style.padding = "24px") },
    Broken: {
      props: { text: "x" },
      play: () => {
        throw new Error("broken story");
      },
    },
    Thrown: {
      props: { text: "x" },
      play: () => {
        throw "plain failure";
      },
    },
    Named: {
      props: { text: "named" },
      play: (el: HTMLElement) => void Object.assign(el, { id: "named" }).style.setProperty("padding", "24px"),
    },
    Labelless: { props: { text: "variant" }, variantOf: "Badge" },
  };
  const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  const frame = (story: string) => $(`.ek-frame[data-story="${story}"]`);
  const center = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  };
  const pointer = (target: Element, type: string, init: PointerEventInit = {}) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, ...init }));
  const badgeSpan = () => frame("Badge").querySelector("x-shadow-badge")!.shadowRoot!.querySelector("span")!;

  async function commentOnBadge() {
    const shield = frame("Badge").querySelector(".ek-shield")!;
    const at = center(badgeSpan());
    pointer(shield, "pointermove", at);
    shield.dispatchEvent(new MouseEvent("click", { bubbles: true, ...at }));
    return $('[aria-label="New annotation"]');
  }

  beforeAll(async () => {
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
      if (init.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return new Response(null, { status: 201 });
      }
      return Response.json([]);
    });
    __ekStories([
      { file: "src/Edge.stories.ts", module: stories, order: ["default", "Badge", "Padded", "Broken", "Thrown", "Named", "Labelless"] },
    ]);
    history.replaceState(null, "", route);
    gallery = startGallery({ route, picks: {}, annotations: true, graph: "/__graph" });
    await gallery.show();
  });

  afterAll(() => {
    gallery.unmount();
    gallery.root.remove();
    vi.unstubAllGlobals();
    history.replaceState(null, "", originalUrl);
  });

  it("does nothing to the view before a canvas is shown, and steps from the index to the first canvas", async () => {
    expect($(".ek-index h1").textContent).toBe("Gallery");
    expect($(".ek-graph-link a").getAttribute("href")).toBe("/__graph");
    gallery.applyView();
    gallery.fit();
    expect(gallery.view).toEqual({ x: 0, y: 0, z: 1 });
    gallery.step(1);
    await vi.waitFor(() => expect(new URLSearchParams(location.search).get("canvas")).toBe("Edge/Shadow"));
  });

  it("keeps the one stylesheet when a second gallery starts", () => {
    const second = startGallery({ route, picks: {}, annotations: false }, undefined);
    expect(document.querySelectorAll("#earkeep-gallery-style")).toHaveLength(1);
    second.unmount();
    second.root.replaceWith();
  });

  it("shows what a story threw, though it is not an Error, alone and on the canvas", async () => {
    history.replaceState(null, "", `${route}?story=Edge/Shadow/Thrown`);
    await gallery.show();
    await vi.waitFor(() => expect($(".ek-error").textContent).toBe("plain failure"));
    history.replaceState(null, "", `${route}?canvas=Edge/Shadow`);
    await gallery.show();
    await vi.waitFor(() => expect(frame("Thrown").querySelector(".ek-error")?.textContent).toBe("plain failure"));
    expect(frame("Labelless").querySelector(".ek-chip")?.textContent).toBe("variant");
  });

  it("annotates an element inside a shadow root, recording the step into it", async () => {
    history.replaceState(null, "", `${route}?canvas=Edge/Shadow`);
    await gallery.show();
    await vi.waitFor(() => expect(document.documentElement.dataset.earkeepCanvas).toBe("ready"));
    gallery.setMode("comment");
    const card = await commentOnBadge();
    expect(card.querySelector(".ek-card-title")!.textContent).toBe("x-shadow-badge › span");
    card.querySelector<HTMLTextAreaElement>(".ek-feedback")!.value = "Bigger";
    card.querySelector<HTMLButtonElement>(".ek-primary")!.click();
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].target.steps).toContain("s");
  });

  it("stops at a shadow host when the point is outside its shadow content", () => {
    const fig = frame("Padded");
    const host = fig.querySelector<HTMLElement>("x-shadow-badge")!;
    const r = host.getBoundingClientRect();
    pointer(fig.querySelector(".ek-shield")!, "pointermove", { clientX: r.left + 4, clientY: r.top + 4 });
    expect(gallery.highlight.style.display).toBe("block");
    expect(parseFloat(gallery.highlight.style.width)).toBeCloseTo(r.width, 2);
  });

  it("saves an annotation whose element went away with no steps", async () => {
    const card = await commentOnBadge();
    card.querySelector<HTMLTextAreaElement>(".ek-feedback")!.value = "Gone";
    badgeSpan().remove();
    card.querySelector<HTMLButtonElement>(".ek-primary")!.click();
    await vi.waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1].target.steps).toEqual([]);
  });

  it("picks nothing in a frame whose story failed to mount, and opens no card there", async () => {
    const fig = frame("Broken");
    await vi.waitFor(() => expect(fig.querySelector(".ek-error")).toBeTruthy());
    const at = center(fig.querySelector(".ek-frame-body")!);
    pointer(fig.querySelector(".ek-shield")!, "pointermove", at);
    expect(gallery.highlight.style.display).not.toBe("block");
    fig.querySelector(".ek-shield")!.dispatchEvent(new MouseEvent("click", { bubbles: true, ...at }));
    expect(document.querySelector('[aria-label="New annotation"]')).toBeNull();
  });

  it("names an element by its id too", async () => {
    gallery.setMode("comment");
    const host = await vi.waitFor(() => frame("Named").querySelector<HTMLElement>("x-shadow-badge#named")!);
    const r = host.getBoundingClientRect();
    const at = { clientX: r.left + 4, clientY: r.top + 4 };
    const shield = frame("Named").querySelector(".ek-shield")!;
    pointer(shield, "pointermove", at);
    shield.dispatchEvent(new MouseEvent("click", { bubbles: true, ...at }));
    const card = $('[aria-label="New annotation"]');
    expect(card.querySelector(".ek-card-title")!.textContent).toBe("x-shadow-badge › x-shadow-badge#named");
    gallery.closeCard();
  });

  it("takes a shortcut pressed with nothing focused", () => {
    gallery.view.z = 2;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true }));
    expect(gallery.view.z).toBe(1);
  });

  it("does not drag from an element of its own placed in the viewport", () => {
    gallery.setMode("move");
    const extra = document.createElement("div");
    $(".ek-viewport").append(extra);
    const before = $(".ek-world").style.transform;
    pointer(extra, "pointerdown", { clientX: 0, clientY: 0 });
    pointer(extra, "pointermove", { clientX: 80, clientY: 80 });
    expect($(".ek-world").style.transform).toBe(before);
  });

  it("redraws the pins every second", async () => {
    const renderPins = vi.spyOn(gallery, "renderPins");
    await new Promise((r) => setTimeout(r, 1100));
    expect(renderPins).toHaveBeenCalled();
  });
});
