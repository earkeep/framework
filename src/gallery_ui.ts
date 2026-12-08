/**
 * The gallery at /__gallery: an index of canvases, one pannable and zoomable canvas per stories
 * module, single stories for screenshots, and annotations saved as files. Served by the Vite plugin
 * in development; stories render directly on the page, without iframes.
 */
import { registry, onStoriesChange, type StoriesEntry } from "./internal.ts";
import { mountStory, storyNames, type AnyStory, type MountedStory } from "./stories.ts";
import type { Meta, StoriesModule } from "./gallery.ts";
import type { ComponentClass } from "./element.ts";

export interface GalleryConfig {
  route: string;
  picks: Record<string, string[]>;
  /** Whether annotations are on. */
  annotations: boolean;
  /** The graph page's route, to link to from the index. */
  graph?: string | null;
}

interface Canvas {
  title: string;
  group: string;
  rank: number;
  entry: StoriesEntry;
  meta: Meta<ComponentClass>;
}

export interface AnnotationTarget {
  /** Child indexes from the story element down, "s" entering a shadow root. */
  steps: (number | "s")[];
  /** Fallback position within the frame, in CSS pixels. */
  point: { x: number; y: number };
}

export interface Annotation {
  id: string;
  canvas: string;
  story: string;
  file: string;
  target: AnnotationTarget;
  shownAs: Record<string, string>;
  component: string[];
  element: string;
  path: string;
  text: string;
  proposedText?: string;
  feedback: string;
  created: string;
}

const API = "/__earkeep/annotations";

// Helpers for finding things on the page.

function canvases(): Canvas[] {
  const list: Canvas[] = [];
  // The gallery's entry imports the stories before it starts the gallery.
  for (const entry of registry.stories!) {
    const meta = (entry.module as StoriesModule).default as Meta<ComponentClass> | undefined;
    if (!meta?.title || !meta.component) continue;
    const group = meta.title.includes("/") ? meta.title.slice(0, meta.title.indexOf("/")) : "Other";
    list.push({ title: meta.title, group, rank: meta.rank ?? 0, entry, meta });
  }
  return list.sort((a, b) => a.group.localeCompare(b.group) || a.rank - b.rank || a.title.localeCompare(b.title));
}

/** Rows of a canvas: label → story names, variants following their base. */
export function layoutRows(entry: StoriesEntry): { label: string; items: { base: string; variants: string[] }[] }[] {
  const mod = entry.module as StoriesModule;
  const meta = mod.default as Meta<ComponentClass>;
  const names = storyNames(entry);
  const story = (n: string) => mod[n] as AnyStory;
  const variantsOf = (base: string) => names.filter((n) => story(n).variantOf === base);
  const isVariant = (n: string) => !!story(n).variantOf && names.includes(story(n).variantOf!);
  const used = new Set<string>();
  const row = (label: string, list: string[]) => {
    const items = list
      .filter((n) => names.includes(n) && !isVariant(n) && !used.has(n))
      .map((base) => {
        used.add(base);
        const variants = variantsOf(base);
        variants.forEach((v) => used.add(v));
        return { base, variants };
      });
    return { label, items };
  };
  const rows = meta.rows ? Object.entries(meta.rows).map(([label, list]) => row(label, list)) : [row("", names)];
  const rest = names.filter((n) => !used.has(n) && !isVariant(n));
  // Without rows the one row takes every name: only listed rows leave any over.
  if (rest.length) rows.push(row("Other", rest));
  // Variants whose base is not shown go last.
  const orphans = names.filter((n) => !used.has(n));
  if (orphans.length) rows.push({ label: "Other", items: orphans.map((base) => ({ base, variants: [] })) });
  return rows.filter((r) => r.items.length);
}

/** Go down through shadow roots to the innermost element at a point. */
function deepElementAt(x: number, y: number, ignore: Element[]): Element | null {
  const saved = ignore.map((el) => [el, (el as HTMLElement).style.pointerEvents] as const);
  for (const el of ignore) (el as HTMLElement).style.pointerEvents = "none";
  try {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  } finally {
    for (const [el, value] of saved) (el as HTMLElement).style.pointerEvents = value;
  }
}

const parentOf = (n: Node): Element | null => (n.parentNode instanceof ShadowRoot ? n.parentNode.host : (n.parentNode as Element | null));

function locate(storyEl: Element, target: Element): (number | "s")[] | null {
  const steps: (number | "s")[] = [];
  for (let n: Node = target; n !== storyEl;) {
    const parent = n.parentNode;
    if (!parent) return null;
    steps.unshift([...parent.childNodes].indexOf(n as ChildNode));
    if (parent instanceof ShadowRoot) {
      steps.unshift("s");
      n = parent.host;
    } else n = parent;
  }
  return steps;
}

function resolveSteps(storyEl: Element, steps: (number | "s")[]): Element | null {
  let n: Node | null = storyEl;
  for (const step of steps) {
    if (!n) return null;
    n = step === "s" ? ((n as Element).shadowRoot as Node | null) : (n.childNodes[step] ?? null);
  }
  return n instanceof Element ? n : null;
}

function describeElement(el: Element): string {
  const classes = [...el.classList].filter((c) => !c.startsWith("ek-")).slice(0, 2);
  return el.localName + (el.id ? `#${el.id}` : "") + classes.map((c) => `.${c}`).join("");
}

function pathOf(storyEl: Element, el: Element): string {
  const parts: string[] = [];
  for (let n: Element | null = el; n; n = n === storyEl ? null : parentOf(n)) {
    const parent = n.parentNode;
    let part = describeElement(n);
    if (parent && n !== storyEl) {
      const same = [...parent.children].filter((c) => c.localName === n!.localName);
      if (same.length > 1)
        part = `${n.localName}:nth-child(${[...parent.children].indexOf(n) + 1})${describeElement(n).slice(n.localName.length)}`;
    }
    parts.unshift(part);
  }
  return parts.join(" > ");
}

function componentsAround(el: Element): string[] {
  const out: string[] = [];
  for (let n: Element | null = el; n; n = parentOf(n)) {
    if (n.classList.contains("ek-frame-body")) break;
    if (n.localName.includes("-")) out.push(n.localName);
  }
  return out;
}

const textOf = (el: Element) => el.textContent!.replace(/\s+/g, " ").trim();

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

// Making stories render inside a frame as they would in a window.

function patchDialogs() {
  const proto = HTMLDialogElement.prototype;
  const original = proto.showModal;
  proto.showModal = function (this: HTMLDialogElement) {
    let frame: Element | null = null;
    for (let n: Element | null = this; n; n = parentOf(n)) if (n.classList?.contains("ek-frame-body")) frame = n;
    if (!frame) return original.call(this);
    // A modal inside a frame covers the frame, not the gallery.
    this.show();
    Object.assign(this.style, {
      position: "fixed",
      inset: "0",
      margin: "auto",
      zIndex: "2147483000",
      boxShadow: "0 0 0 100vmax rgba(0, 0, 0, 0.35)",
    });
    this.setAttribute("data-earkeep-modal", "");
    this.addEventListener(
      "close",
      () => {
        this.removeAttribute("data-earkeep-modal");
        for (const p of ["position", "inset", "margin", "z-index", "box-shadow"]) this.style.removeProperty(p);
      },
      { once: true },
    );
  };
}

const STYLE = `
.ek-gallery, .ek-gallery * { box-sizing: border-box; }
.ek-gallery { --ek-bg: #f4f4f2; --ek-fg: #1d1d1b; --ek-muted: #6d6d68; --ek-line: #dcdcd6; --ek-panel: #fff; --ek-accent: #3b5bdb; --ek-pin: #e8590c;
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ek-fg); }
.ek-gallery[data-ek-dark] { --ek-bg: #1b1b1d; --ek-fg: #ececea; --ek-muted: #9a9a94; --ek-line: #34343a; --ek-panel: #252528; --ek-accent: #7c94ff; }
.ek-index { min-height: 100vh; background: var(--ek-bg); padding: 32px 24px; }
.ek-index h1 { font-size: 20px; margin: 0 0 24px; }
.ek-index h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--ek-muted); margin: 24px 0 8px; }
.ek-index ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
.ek-index a { display: block; padding: 12px 14px; background: var(--ek-panel); border: 1px solid var(--ek-line); border-radius: 8px; color: inherit; text-decoration: none; }
.ek-index a:hover { border-color: var(--ek-accent); }
.ek-index small { color: var(--ek-muted); display: block; }
.ek-toolbar { position: fixed; top: 0; left: 0; right: 0; height: 44px; display: flex; align-items: center; gap: 8px; padding: 0 12px; background: var(--ek-panel); border-bottom: 1px solid var(--ek-line); z-index: 2147483100; }
.ek-toolbar a { color: inherit; }
.ek-toolbar .ek-title { font-weight: 600; margin-right: auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ek-toolbar button, .ek-toolbar select { font: inherit; color: inherit; background: var(--ek-bg); border: 1px solid var(--ek-line); border-radius: 6px; padding: 3px 8px; cursor: pointer; }
.ek-toolbar button[aria-pressed="true"] { background: var(--ek-accent); border-color: var(--ek-accent); color: #fff; }
.ek-toolbar .ek-zoom { min-width: 48px; text-align: right; color: var(--ek-muted); font-variant-numeric: tabular-nums; }
.ek-viewport { position: fixed; inset: 44px 0 0 0; overflow: hidden; background: var(--ek-bg); background-image: radial-gradient(var(--ek-line) 1px, transparent 1px); background-size: 24px 24px; touch-action: none; }
.ek-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; padding: 40px; width: max-content; }
.ek-row { margin-bottom: 56px; }
.ek-row-label { font-size: 15px; font-weight: 600; margin: 0 0 14px; color: var(--ek-muted); }
.ek-row-items { display: flex; flex-wrap: nowrap; align-items: flex-start; gap: 40px; }
.ek-versions { display: flex; gap: 24px; align-items: flex-start; padding: 26px 16px 16px; border: 1px dashed var(--ek-line); border-radius: 12px; position: relative; }
.ek-versions-label { position: absolute; top: 6px; left: 16px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--ek-muted); }
.ek-frame { margin: 0; position: relative; }
.ek-frame figcaption { font-size: 12px; color: var(--ek-muted); margin: 0 0 6px; display: flex; gap: 6px; align-items: center; }
.ek-chip { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--ek-accent); color: #fff; }
.ek-frame-body { position: relative; background: var(--ek-frame-bg, #fff); color: #000; box-shadow: 0 1px 3px rgba(0,0,0,.12), 0 0 0 1px var(--ek-line); border-radius: 4px; transform: translateZ(0); min-width: 24px; min-height: 24px; }
.ek-frame-body[data-layout="inline"] { display: inline-block; }
.ek-frame-body[data-layout="inline"]:not([data-fixed-size]) { padding: 12px; }
.ek-frame-body[data-layout="fullscreen"], .ek-frame-body[data-fixed-size] { overflow: hidden; container-type: size; }
.ek-frame-body[data-layout="page"] { container-type: inline-size; }
.ek-frame.ek-active .ek-frame-body { box-shadow: 0 0 0 2px var(--ek-accent); }
.ek-shield { position: absolute; inset: 0; z-index: 2147483001; cursor: grab; }
.ek-frame.ek-active .ek-shield { display: none; }
.ek-gallery[data-mode="comment"] .ek-shield { cursor: crosshair; }
.ek-error { color: #c92a2a; white-space: pre-wrap; font: 12px ui-monospace, monospace; padding: 8px; max-width: 480px; }
.ek-highlight { position: fixed; pointer-events: none; border: 2px solid var(--ek-pin); background: rgba(232, 89, 12, .08); z-index: 2147483050; display: none; }
.ek-pin { position: absolute; z-index: 2147483002; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50% 50% 50% 0; background: var(--ek-pin); color: #fff; font-size: 11px; font-weight: 700; display: grid; place-items: center; cursor: pointer; border: 2px solid #fff; box-shadow: 0 1px 3px rgba(0,0,0,.3); }
.ek-card { position: fixed; z-index: 2147483200; width: 320px; background: var(--ek-panel); border: 1px solid var(--ek-line); border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.18); padding: 12px; display: grid; gap: 8px; }
.ek-card-title { font-weight: 600; font-family: ui-monospace, monospace; font-size: 12px; word-break: break-all; }
.ek-card label { display: grid; gap: 4px; color: var(--ek-muted); font-size: 12px; }
.ek-card textarea { font: inherit; color: var(--ek-fg); background: var(--ek-bg); border: 1px solid var(--ek-line); border-radius: 6px; padding: 6px; min-height: 52px; resize: vertical; }
.ek-card .ek-actions { display: flex; gap: 6px; justify-content: flex-end; }
.ek-card button { font: inherit; border-radius: 6px; padding: 4px 10px; border: 1px solid var(--ek-line); background: var(--ek-bg); color: var(--ek-fg); cursor: pointer; }
.ek-card button.ek-primary { background: var(--ek-accent); border-color: var(--ek-accent); color: #fff; }
.ek-help { position: fixed; inset: 0; z-index: 2147483300; display: grid; place-items: center; background: rgba(0,0,0,.35); }
.ek-help > div { background: var(--ek-panel); border-radius: 12px; padding: 20px 24px; min-width: 320px; }
.ek-help table { border-collapse: collapse; }
.ek-help td { padding: 4px 12px 4px 0; }
.ek-help kbd { font: 12px ui-monospace, monospace; border: 1px solid var(--ek-line); border-bottom-width: 2px; border-radius: 4px; padding: 0 5px; }
.ek-alone { display: inline-block; }
`;

const SHORTCUTS: [string, string][] = [
  ["Wheel", "Pan"],
  ["Ctrl/⌘ + wheel", "Zoom"],
  ["Double-click a frame", "Interact with it"],
  ["Esc", "Leave the frame, close a card"],
  ["1", "Fit the canvas"],
  ["0", "Zoom to 100%"],
  ["[ / ]", "Previous or next canvas"],
  ["V / C", "Move or comment mode"],
  ["D", "Flip the theme"],
  ["?", "These shortcuts"],
];

/** The part of Vite's HMR client the gallery listens on. */
export interface HotChannel {
  on(event: string, cb: () => void): void;
}

export function startGallery(config: GalleryConfig, hot: HotChannel | undefined = (import.meta as unknown as { hot?: HotChannel }).hot) {
  if (!document.getElementById("earkeep-gallery-style")) {
    const style = document.createElement("style");
    style.id = "earkeep-gallery-style";
    style.textContent = STYLE;
    document.head.append(style);
  }
  patchDialogs();
  const gallery = new Gallery(config);
  gallery.show();
  onStoriesChange(() => gallery.storiesChanged());
  addEventListener("popstate", () => gallery.show());
  // The Vite plugin sends this when a file in .earkeep/ changes.
  hot?.on("earkeep:annotations", () => void gallery.loadAnnotations());
  return gallery;
}

class Gallery {
  config: GalleryConfig;
  root = h("div", { class: "ek-gallery" });
  picks: Record<string, string> = {};
  mounted: { name: string; story: MountedStory; frame: HTMLElement; body: HTMLElement }[] = [];
  canvas: Canvas | null = null;
  view = { x: 0, y: 0, z: 1 };
  mode: "move" | "comment" = "move";
  active: HTMLElement | null = null;
  annotations: Annotation[] = [];
  world: HTMLElement | null = null;
  viewport: HTMLElement | null = null;
  zoomLabel: HTMLElement | null = null;
  highlight = h("div", { class: "ek-highlight" });
  card: HTMLElement | null = null;
  help: HTMLElement | null = null;
  #generation = 0;
  #pinTimer = 0;
  #keys = (e: KeyboardEvent) => this.onKey(e);

  constructor(config: GalleryConfig) {
    this.config = config;
    document.body.append(this.root);
    addEventListener("keydown", this.#keys);
    addEventListener("resize", () => this.renderPins());
  }

  params() {
    return new URLSearchParams(location.search);
  }

  readPicks() {
    const params = this.params();
    this.picks = {};
    for (const [name, values] of Object.entries(this.config.picks)) {
      const value = params.get(name);
      this.picks[name] = value && values.includes(value) ? value : values[0];
    }
    if (this.picks.theme === "dark") this.root.setAttribute("data-ek-dark", "");
    else this.root.removeAttribute("data-ek-dark");
  }

  /** Data attributes for the picks, set on every frame. */
  applyPicks(el: HTMLElement) {
    for (const [name, value] of Object.entries(this.picks)) el.dataset[name] = value;
  }

  url(params: Record<string, string | null>) {
    const next = this.params();
    for (const [k, v] of Object.entries(params)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    const q = next.toString();
    return this.config.route + (q ? `?${q}` : "");
  }

  navigate(params: Record<string, string | null>) {
    history.pushState(null, "", this.url(params));
    void this.show();
  }

  unmount() {
    for (const m of this.mounted) m.story.dispose();
    this.mounted = [];
    this.active = null;
    this.closeCard();
    clearInterval(this.#pinTimer);
    this.root.replaceChildren();
    this.world = this.viewport = null;
  }

  async show() {
    const generation = ++this.#generation;
    this.unmount();
    this.readPicks();
    const params = this.params();
    const single = params.get("story");
    const title = params.get("canvas");
    if (single) return this.showStory(single, generation);
    const canvas = title ? canvases().find((c) => c.title === title) : null;
    if (title && !canvas) {
      this.root.append(
        h(
          "div",
          { class: "ek-index" },
          h("p", {}, `No canvas called "${title}". `, h("a", { href: this.config.route }, "Back to the index")),
        ),
      );
      return;
    }
    if (!canvas) return this.showIndex();
    return this.showCanvas(canvas, generation, false);
  }

  showIndex() {
    document.title = "Gallery";
    this.canvas = null;
    const index = h("div", { class: "ek-index" }, h("h1", {}, "Gallery"));
    if (this.config.graph)
      index.append(h("div", { class: "ek-graph-link" }, h("a", { href: this.config.graph }, "Graph of views and services")));
    const groups = new Map<string, Canvas[]>();
    for (const c of canvases()) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
    if (!groups.size) index.append(h("p", {}, "No stories yet. Add a *.stories.ts file next to a component."));
    for (const [group, list] of groups) {
      index.append(h("h2", {}, group));
      const ul = h("ul");
      for (const c of list) {
        const a = h(
          "a",
          { href: this.url({ canvas: c.title, story: null }) },
          c.title.slice(c.group.length + 1) || c.title,
          h("small", {}, `${storyNames(c.entry).length} stories`),
        );
        a.addEventListener("click", (e) => {
          e.preventDefault();
          this.navigate({ canvas: c.title, story: null });
        });
        ul.append(h("li", {}, a));
      }
      index.append(ul);
    }
    this.root.append(index);
  }

  async showStory(spec: string, generation: number) {
    const slash = spec.lastIndexOf("/");
    const title = spec.slice(0, slash);
    const name = spec.slice(slash + 1);
    const canvas = canvases().find((c) => c.title === title);
    const story = canvas && ((canvas.entry.module as StoriesModule)[name] as AnyStory | undefined);
    document.title = `${name} · ${title}`;
    for (const [k, v] of Object.entries(this.picks)) document.documentElement.dataset[k] = v;
    if (!canvas || !story || typeof story !== "object") {
      this.root.append(h("p", { class: "ek-error" }, `No story "${name}" in "${title}".`));
      document.documentElement.dataset.earkeepStory = "error";
      return;
    }
    const wrapper = h("div", { class: "ek-alone ek-frame-body", "data-layout": story.layout ?? canvas.meta.layout ?? "inline" });
    this.applyPicks(wrapper);
    this.sizeFrame(wrapper, story, canvas.meta);
    if (wrapper.dataset.layout === "fullscreen")
      Object.assign(wrapper.style, { width: "100vw", height: "100vh", boxShadow: "none", borderRadius: "0" });
    else Object.assign(wrapper.style, { boxShadow: "none" });
    this.root.append(wrapper);
    try {
      const mounted = await mountStory(canvas.meta.component, story, wrapper);
      if (generation !== this.#generation) return mounted.dispose();
      this.mounted.push({ name, story: mounted, frame: wrapper, body: wrapper });
      document.documentElement.dataset.earkeepStory = "ready";
    } catch (e) {
      wrapper.append(h("div", { class: "ek-error" }, String((e as Error)?.stack ?? e)));
      document.documentElement.dataset.earkeepStory = "error";
    }
  }

  sizeFrame(body: HTMLElement, story: AnyStory, meta: Meta<ComponentClass>) {
    const layout = story.layout ?? meta.layout ?? "inline";
    body.dataset.layout = layout;
    if (story.frameSize) {
      body.dataset.fixedSize = "";
      body.style.width = `${story.frameSize.width}px`;
      body.style.height = `${story.frameSize.height}px`;
    } else if (layout === "fullscreen") {
      body.style.width = `${innerWidth}px`;
      body.style.height = `${innerHeight}px`;
    } else if (layout === "page") {
      body.style.width = `${story.pageWidth ?? 1280}px`;
    }
  }

  toolbar(canvas: Canvas) {
    const list = canvases();
    const i = list.findIndex((c) => c.title === canvas.title);
    const index = h("a", { href: this.config.route }, "Gallery");
    index.addEventListener("click", (e) => {
      e.preventDefault();
      this.navigate({ canvas: null, story: null });
    });
    const prev = h("button", { title: "Previous canvas ([)", "aria-label": "Previous canvas" }, "‹");
    const next = h("button", { title: "Next canvas (])", "aria-label": "Next canvas" }, "›");
    prev.addEventListener("click", () => this.step(-1));
    next.addEventListener("click", () => this.step(1));
    if (i <= 0) prev.setAttribute("disabled", "");
    if (i >= list.length - 1) next.setAttribute("disabled", "");
    const move = h("button", { "aria-pressed": String(this.mode === "move"), title: "Move (V)", "data-mode": "move" }, "Move");
    const comment = h(
      "button",
      { "aria-pressed": String(this.mode === "comment"), title: "Comment (C)", "data-mode": "comment" },
      "Comment",
    );
    move.addEventListener("click", () => this.setMode("move"));
    comment.addEventListener("click", () => this.setMode("comment"));
    const bar = h(
      "div",
      { class: "ek-toolbar" },
      index,
      h("span", {}, "/"),
      h("span", { class: "ek-title" }, canvas.title),
      prev,
      next,
      move,
    );
    if (this.config.annotations) bar.append(comment);
    for (const [name, values] of Object.entries(this.config.picks)) {
      const select = h(
        "select",
        { "aria-label": name, "data-pick": name },
        ...values.map((v) => h("option", { value: v }, `${name}: ${v}`)),
      );
      select.value = this.picks[name];
      select.addEventListener("change", () => this.setPick(name, select.value));
      bar.append(select);
    }
    this.zoomLabel = h("span", { class: "ek-zoom" });
    const helpButton = h("button", { title: "Shortcuts (?)" }, "?");
    helpButton.addEventListener("click", () => this.toggleHelp());
    bar.append(this.zoomLabel, helpButton);
    return bar;
  }

  async showCanvas(canvas: Canvas, generation: number, keepView: boolean) {
    this.canvas = canvas;
    document.title = `${canvas.title} · Gallery`;
    this.root.dataset.mode = this.mode;
    const viewport = h("div", { class: "ek-viewport" });
    const world = h("div", { class: "ek-world" });
    viewport.append(world);
    this.root.append(this.toolbar(canvas), viewport, this.highlight);
    this.viewport = viewport;
    this.world = world;
    this.bindViewport(viewport);
    const mod = canvas.entry.module as StoriesModule;
    const mounts: Promise<void>[] = [];
    const frame = (name: string) => {
      const story = mod[name] as AnyStory;
      const caption = h("figcaption", {}, name);
      if (story.variantOf) caption.append(h("span", { class: "ek-chip" }, story.variantLabel ?? "variant"));
      const body = h("div", { class: "ek-frame-body" });
      this.applyPicks(body);
      this.sizeFrame(body, story, canvas.meta);
      const shield = h("div", { class: "ek-shield" });
      const fig = h("figure", { class: "ek-frame", "data-story": name }, caption, body, shield);
      this.bindShield(fig, shield);
      mounts.push(
        mountStory(canvas.meta.component, story, body).then(
          (mounted) => {
            if (generation !== this.#generation) return mounted.dispose();
            this.mounted.push({ name, story: mounted, frame: fig, body });
          },
          (e) => void body.append(h("div", { class: "ek-error" }, String((e as Error)?.stack ?? e))),
        ),
      );
      return fig;
    };
    for (const row of layoutRows(canvas.entry)) {
      const items = h("div", { class: "ek-row-items" });
      for (const item of row.items) {
        if (!item.variants.length) items.append(frame(item.base));
        else
          items.append(
            h(
              "div",
              { class: "ek-versions" },
              h("span", { class: "ek-versions-label" }, "versions"),
              frame(item.base),
              ...item.variants.map(frame),
            ),
          );
      }
      world.append(
        h(
          "section",
          { class: "ek-row", "data-row": row.label },
          ...(row.label ? [h("h2", { class: "ek-row-label" }, row.label)] : []),
          items,
        ),
      );
    }
    if (!keepView) this.view = { x: 0, y: 0, z: 1 };
    this.applyView();
    await Promise.all(mounts);
    if (generation !== this.#generation) return;
    if (!keepView) this.fit(true);
    document.documentElement.dataset.earkeepCanvas = "ready";
    await this.loadAnnotations();
    this.#pinTimer = window.setInterval(() => this.renderPins(), 1000);
  }

  /** Stories changed (hot update): mount the canvas again, keeping the view. */
  storiesChanged() {
    if (!this.canvas) return void this.show();
    const canvas = canvases().find((c) => c.title === this.canvas!.title);
    if (!canvas) return void this.show();
    const generation = ++this.#generation;
    const view = { ...this.view };
    this.unmount();
    this.view = view;
    void this.showCanvas(canvas, generation, true);
  }

  step(delta: number) {
    const list = canvases();
    const i = this.canvas ? list.findIndex((c) => c.title === this.canvas!.title) : -1;
    const next = list[i + delta];
    if (next) this.navigate({ canvas: next.title });
  }

  setMode(mode: "move" | "comment") {
    this.mode = mode;
    this.root.dataset.mode = mode;
    for (const b of this.root.querySelectorAll<HTMLElement>(".ek-toolbar [data-mode]"))
      b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    if (mode === "move") this.highlight.style.display = "none";
    this.leaveFrame();
  }

  setPick(name: string, value: string) {
    history.replaceState(null, "", this.url({ [name]: value }));
    this.readPicks();
    for (const m of this.mounted) this.applyPicks(m.body);
    for (const select of this.root.querySelectorAll<HTMLSelectElement>("select[data-pick]"))
      select.value = this.picks[select.dataset.pick!];
    this.renderPins();
  }

  // Panning and zooming.

  applyView() {
    if (!this.world) return;
    this.world.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.z})`;
    // The toolbar, with its zoom label, is drawn before the world it zooms.
    this.zoomLabel!.textContent = `${Math.round(this.view.z * 100)}%`;
  }

  zoomAt(z: number, cx: number, cy: number) {
    const next = Math.min(4, Math.max(0.1, z));
    this.view.x = cx - ((cx - this.view.x) * next) / this.view.z;
    this.view.y = cy - ((cy - this.view.y) * next) / this.view.z;
    this.view.z = next;
    this.applyView();
  }

  fit(onlyShrink = false) {
    if (!this.world || !this.viewport) return;
    const w = this.world.offsetWidth;
    const hgt = this.world.offsetHeight;
    const vw = this.viewport.clientWidth;
    const vh = this.viewport.clientHeight;
    let z = Math.min(vw / w, vh / hgt);
    if (onlyShrink) z = Math.min(1, z);
    z = Math.min(4, Math.max(0.1, z));
    this.view = { z, x: Math.max(0, (vw - w * z) / 2), y: onlyShrink ? 0 : Math.max(0, (vh - hgt * z) / 2) };
    this.applyView();
  }

  bindViewport(viewport: HTMLElement) {
    viewport.addEventListener(
      "wheel",
      (e) => {
        if (this.active && this.active.contains(e.target as Node)) return;
        e.preventDefault();
        const rect = viewport.getBoundingClientRect();
        if (e.ctrlKey || e.metaKey) {
          this.zoomAt(this.view.z * Math.exp(-e.deltaY * 0.01), e.clientX - rect.left, e.clientY - rect.top);
        } else {
          this.view.x -= e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
          this.view.y -= e.shiftKey && !e.deltaX ? 0 : e.deltaY;
          this.applyView();
        }
      },
      { passive: false },
    );
    viewport.addEventListener("pointerdown", (e) => {
      const target = e.target as Element;
      if (
        target !== viewport &&
        target !== this.world &&
        !target.classList.contains("ek-shield") &&
        !target.closest(".ek-row-label, .ek-versions, figcaption, .ek-row")
      )
        return;
      if (target.classList.contains("ek-shield") && this.mode === "comment") return;
      if (this.active && !target.classList.contains("ek-shield")) this.leaveFrame();
      this.drag(e);
    });
  }

  drag(e: PointerEvent) {
    const start = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y };
    const el = e.target as Element;
    el.setPointerCapture?.(e.pointerId);
    const move = (m: PointerEvent) => {
      this.view.x = start.vx + m.clientX - start.x;
      this.view.y = start.vy + m.clientY - start.y;
      this.applyView();
    };
    const up = () => {
      el.removeEventListener("pointermove", move as EventListener);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move as EventListener);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  // Frames: input goes to a story only once entered.

  bindShield(fig: HTMLElement, shield: HTMLElement) {
    shield.addEventListener("dblclick", () => {
      if (this.mode === "move") this.enterFrame(fig);
    });
    shield.addEventListener("pointermove", (e) => {
      if (this.mode !== "comment") return;
      const target = this.pick(fig, e.clientX, e.clientY);
      if (!target) return void (this.highlight.style.display = "none");
      const r = target.getBoundingClientRect();
      Object.assign(this.highlight.style, {
        display: "block",
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    });
    shield.addEventListener("pointerleave", () => (this.highlight.style.display = "none"));
    shield.addEventListener("click", (e) => {
      if (this.mode !== "comment") return;
      const target = this.pick(fig, e.clientX, e.clientY);
      if (target) this.openNewCard(fig, target, e.clientX, e.clientY);
    });
  }

  /** The story element under a point in a frame, ignoring the gallery's own layers. */
  pick(fig: HTMLElement, x: number, y: number): Element | null {
    const shield = fig.querySelector(".ek-shield")!;
    const el = deepElementAt(x, y, [shield, this.highlight, ...fig.querySelectorAll(".ek-pin")]);
    const mounted = this.mounted.find((m) => m.frame === fig);
    if (!el || !mounted) return null;
    for (let n: Element | null = el; n; n = parentOf(n)) if (n === mounted.story.element) return el;
    return null;
  }

  enterFrame(fig: HTMLElement) {
    this.leaveFrame();
    this.active = fig;
    fig.classList.add("ek-active");
  }

  leaveFrame() {
    if (!this.active) return;
    this.active.classList.remove("ek-active");
    this.active = null;
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  onKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (this.help) return this.toggleHelp();
      if (this.card) return this.closeCard();
      return this.leaveFrame();
    }
    const target = e.composedPath()[0] as HTMLElement | undefined;
    if (this.active || !this.canvas || e.ctrlKey || e.metaKey || e.altKey) return;
    if (target && (target.isContentEditable || /^(input|textarea|select)$/i.test(target.localName ?? ""))) return;
    const actions: Record<string, () => void> = {
      "1": () => this.fit(),
      "0": () => {
        this.view = { x: 0, y: 0, z: 1 };
        this.applyView();
      },
      "[": () => this.step(-1),
      "]": () => this.step(1),
      v: () => this.setMode("move"),
      c: () => this.config.annotations && this.setMode("comment"),
      d: () => {
        const values = this.config.picks.theme;
        if (values?.length) this.setPick("theme", values[(values.indexOf(this.picks.theme) + 1) % values.length]);
      },
      "?": () => this.toggleHelp(),
    };
    const action = actions[e.key.toLowerCase()] ?? actions[e.key];
    if (action) {
      e.preventDefault();
      action();
    }
  }

  toggleHelp() {
    if (this.help) {
      this.help.remove();
      this.help = null;
      return;
    }
    const rows = SHORTCUTS.map(([k, v]) =>
      h("tr", {}, h("td", {}, ...k.split(" / ").flatMap((p, i) => (i ? [" / ", h("kbd", {}, p)] : [h("kbd", {}, p)]))), h("td", {}, v)),
    );
    this.help = h(
      "div",
      { class: "ek-help", role: "dialog", "aria-label": "Shortcuts" },
      h("div", {}, h("h2", {}, "Shortcuts"), h("table", {}, ...rows)),
    );
    this.help.addEventListener("click", () => this.toggleHelp());
    this.root.append(this.help);
  }

  // Annotations.

  async loadAnnotations() {
    if (!this.config.annotations) return;
    try {
      const response = await fetch(API);
      this.annotations = response.ok ? await response.json() : [];
    } catch {
      this.annotations = [];
    }
    this.renderPins();
  }

  renderPins() {
    for (const pin of this.root.querySelectorAll(".ek-pin")) pin.remove();
    if (!this.canvas) return;
    let n = 0;
    for (const a of this.annotations) {
      if (a.canvas !== this.canvas.title) continue;
      const m = this.mounted.find((x) => x.name === a.story);
      if (!m) continue;
      n++;
      const el = resolveSteps(m.story.element, a.target.steps);
      let { x, y } = a.target.point;
      if (el) {
        const r = el.getBoundingClientRect();
        const b = m.body.getBoundingClientRect();
        x = (r.left - b.left) / this.view.z;
        y = (r.top - b.top) / this.view.z;
      }
      const pin = h("div", { class: "ek-pin", title: a.feedback, "data-annotation": a.id }, String(n));
      Object.assign(pin.style, { left: `${x + m.body.offsetLeft}px`, top: `${y + m.body.offsetTop}px` });
      pin.addEventListener("pointerdown", (e) => e.stopPropagation());
      pin.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openExistingCard(a, e.clientX, e.clientY);
      });
      m.frame.append(pin);
    }
  }

  closeCard() {
    this.card?.remove();
    this.card = null;
  }

  placeCard(card: HTMLElement, x: number, y: number) {
    this.closeCard();
    this.card = card;
    this.root.append(card);
    const w = 320;
    card.style.left = `${Math.min(x + 12, innerWidth - w - 12)}px`;
    card.style.top = `${Math.max(56, Math.min(y + 12, innerHeight - card.offsetHeight - 12))}px`;
  }

  openNewCard(fig: HTMLElement, target: Element, x: number, y: number) {
    const m = this.mounted.find((mm) => mm.frame === fig)!;
    const canvas = this.canvas!;
    const text = textOf(target);
    const textArea = h("textarea", { class: "ek-text", "aria-label": "Text" });
    textArea.value = text;
    const feedback = h("textarea", { class: "ek-feedback", "aria-label": "Feedback", placeholder: "What should change?" });
    const save = h("button", { class: "ek-primary" }, "Save");
    const cancel = h("button", {}, "Cancel");
    const components = componentsAround(target);
    // A target is inside the story's element, a component: there is always one around it.
    const title = `${components[0]} › ${describeElement(target)}`;
    const card = h(
      "div",
      { class: "ek-card", role: "dialog", "aria-label": "New annotation" },
      h("div", { class: "ek-card-title" }, title),
    );
    if (text) card.append(h("label", {}, "Text (edit to propose new copy)", textArea));
    card.append(h("label", {}, "Feedback", feedback), h("div", { class: "ek-actions" }, cancel, save));
    cancel.addEventListener("click", () => this.closeCard());
    save.addEventListener("click", async () => {
      if (!feedback.value.trim() && textArea.value === text) return feedback.focus();
      const tr = target.getBoundingClientRect();
      const br = m.body.getBoundingClientRect();
      const annotation: Omit<Annotation, "id" | "created"> = {
        canvas: canvas.title,
        story: m.name,
        file: canvas.entry.file,
        target: {
          steps: locate(m.story.element, target) ?? [],
          point: { x: Math.round((tr.left - br.left) / this.view.z), y: Math.round((tr.top - br.top) / this.view.z) },
        },
        shownAs: { ...this.picks },
        component: components,
        element: describeElement(target),
        path: pathOf(m.story.element, target),
        text,
        ...(text && textArea.value !== text ? { proposedText: textArea.value } : {}),
        feedback: feedback.value.trim(),
      };
      save.setAttribute("disabled", "");
      const response = await fetch(API, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(annotation),
      });
      if (!response.ok) {
        save.removeAttribute("disabled");
        card.append(h("div", { class: "ek-error" }, `Could not save: ${response.status} ${await response.text()}`));
        return;
      }
      this.closeCard();
      await this.loadAnnotations();
    });
    this.placeCard(card, x, y);
    feedback.focus();
  }

  openExistingCard(a: Annotation, x: number, y: number) {
    const resolve = h("button", {}, "Resolve");
    const close = h("button", { class: "ek-primary" }, "Close");
    const card = h(
      "div",
      { class: "ek-card", role: "dialog", "aria-label": "Annotation" },
      h("div", { class: "ek-card-title" }, `${a.component[0] ? `${a.component[0]} › ` : ""}${a.element}`),
      h("div", {}, a.feedback),
      ...(a.proposedText ? [h("div", {}, `Proposed text: “${a.proposedText}”`)] : []),
      h(
        "small",
        {},
        `.earkeep/${a.id}.md · shown as ${
          Object.entries(a.shownAs)
            .map(([k, v]) => `${k}=${v}`)
            .join(", ") || "default"
        }`,
      ),
      h("div", { class: "ek-actions" }, resolve, close),
    );
    close.addEventListener("click", () => this.closeCard());
    resolve.addEventListener("click", async () => {
      await fetch(`${API}/${encodeURIComponent(a.id)}`, { method: "DELETE" });
      this.closeCard();
      await this.loadAnnotations();
    });
    this.placeCard(card, x, y);
  }
}
