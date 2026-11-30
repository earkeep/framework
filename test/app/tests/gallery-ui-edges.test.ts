/**
 * Gallery UI edges that gallery-ui.test.ts does not reach: annotating inside shadow roots,
 * targets that vanish before saving, and calls made before a canvas is shown. Browser only.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { __ekStories } from "../../../src/internal.ts";
import { startGallery } from "../../../src/gallery-ui.ts";
import { ShadowBadge } from "../src/components/ShadowBadge";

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
    Broken: { props: { text: "x" }, play: () => { throw new Error("broken story"); } },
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
    __ekStories([{ file: "src/Edge.stories.ts", module: stories, order: ["default", "Badge", "Padded", "Broken"] }]);
    history.replaceState(null, "", route);
    gallery = startGallery({ route, picks: {}, annotations: true });
    await gallery.show();
  });

  afterAll(() => {
    gallery.unmount();
    gallery.root.remove();
    vi.unstubAllGlobals();
    history.replaceState(null, "", originalUrl);
  });

  it("does nothing to the view before a canvas is shown", () => {
    expect($(".ek-index h1").textContent).toBe("Gallery");
    gallery.applyView();
    gallery.fit();
    expect(gallery.view).toEqual({ x: 0, y: 0, z: 1 });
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

  it("picks nothing in a frame whose story failed to mount", async () => {
    const fig = frame("Broken");
    await vi.waitFor(() => expect(fig.querySelector(".ek-error")).toBeTruthy());
    pointer(fig.querySelector(".ek-shield")!, "pointermove", center(fig.querySelector(".ek-frame-body")!));
    expect(gallery.highlight.style.display).not.toBe("block");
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
