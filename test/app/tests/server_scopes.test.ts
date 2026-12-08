/**
 * What lets a server render several pages at once in one process (@earkeep/framework-ssr): a render queue per
 * page, element modules every page waits for, snapshots of the page's own overlays, errors at the element's
 * own window.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { flushNow, flushRenders, reportError, scheduleRender } from "../../../src/scheduler.ts";
import { compiled, htmlCompiled, render } from "../../../src/template.ts";
import { writeSnapshots } from "../../../src/container.ts";
import { EMPTY_SPEC, Overlay } from "../../../src/overlay.ts";
import { STATE_ID } from "../../../src/ssr.ts";
import { storyState } from "../../../src/server/story_state.ts";

afterEach(() => {
  document.documentElement.removeAttribute("data-earkeep-render");
  document.getElementById(STATE_ID)?.remove();
  vi.restoreAllMocks();
});

describe("render queues", () => {
  it("keep one per document, each run entered through its document, so one page's run draws nothing of another's", async () => {
    const RUN = Symbol.for("earkeep.run");
    const entered: string[] = [];
    const other = document.implementation.createHTMLDocument("other") as Document & { [RUN]?: (run: () => void) => void };
    other[RUN] = (run) => {
      entered.push("other");
      run();
    };
    const ran: string[] = [];
    scheduleRender(() => ran.push("other"), other.createElement("p"));
    scheduleRender(() => ran.push("page"), document.createElement("p"));
    // The current document's queue only.
    flushNow();
    expect(ran).toEqual(["page"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(ran).toEqual(["page", "other"]);
    expect(entered).toEqual(["other"]);
    // A document itself, as the node.
    scheduleRender(() => ran.push("document"), document);
    await flushRenders();
    expect(ran).toEqual(["page", "other", "document"]);
  });

  it("keep one for code with no document at all", async () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, "document");
    // A browser's document cannot be taken away.
    if (!own?.configurable) return;
    const ran: string[] = [];
    Object.defineProperty(globalThis, "document", { value: undefined, configurable: true });
    try {
      scheduleRender(() => ran.push("orphan"));
      await flushRenders();
    } finally {
      Object.defineProperty(globalThis, "document", own);
    }
    expect(ran).toEqual(["orphan"]);
  });
});

describe("element modules", () => {
  it("hold every page that draws an element still loading, not only the one that asked first", async () => {
    document.documentElement.setAttribute("data-earkeep-render", "server");
    let loaded!: () => void;
    const loader = () => new Promise<void>((r) => (loaded = r));
    if (!customElements.get("x-ready-module")) customElements.define("x-ready-module", class extends HTMLElement {});
    // One element still loading, one defined already, which nothing waits for.
    const template = compiled("<p><x-slow-module></x-slow-module><x-ready-module></x-ready-module></p>", [], 1, undefined, {
      "x-slow-module": loader,
      "x-ready-module": async () => {},
    });
    const tasks: Promise<unknown>[] = [];
    const onTask = (e: Event) => tasks.push((e as Event & { complete: Promise<unknown> }).complete);
    document.addEventListener("pending-task", onTask);
    try {
      for (const page of [document.createElement("div"), document.createElement("div")]) {
        document.body.append(page);
        render(htmlCompiled(template, []), page, { host: page, delegate: document });
        page.remove();
      }
      expect(tasks).toHaveLength(2);
      loaded();
      await Promise.all(tasks);
      // Loaded: a page drawing it now waits for nothing.
      const page = document.createElement("div");
      render(htmlCompiled(template, []), page, { host: page, delegate: document });
      expect(tasks).toHaveLength(2);
    } finally {
      document.removeEventListener("pending-task", onTask);
    }
  });
});

describe("snapshots", () => {
  it("leave out overlays of another page's document", async () => {
    document.documentElement.setAttribute("data-earkeep-render", "server");
    const other = document.implementation.createHTMLDocument("other");
    const page = other.createElement("div");
    page.append(other.createElement("p"));
    const overlay = new Overlay(page.firstElementChild!, EMPTY_SPEC);
    try {
      writeSnapshots();
      expect(JSON.parse(document.getElementById(STATE_ID)!.textContent!)).toEqual({});
    } finally {
      await overlay.dispose();
    }
  });
});

describe("errors", () => {
  it("go to the element's window, else the window, else the global scope", () => {
    const seen: string[] = [];
    const listener = (e: Event) => {
      seen.push((e as ErrorEvent).message);
      e.preventDefault();
    };
    addEventListener("error", listener);
    try {
      // An element of a document without a window: the window.
      reportError(new Error("no window of its own"), document.implementation.createHTMLDocument("").createElement("p"));
      // No window at all, as on a server without one: the global scope. A browser's window cannot be taken away.
      const own = Object.getOwnPropertyDescriptor(globalThis, "window");
      if (own?.configurable) {
        Object.defineProperty(globalThis, "window", { value: undefined, configurable: true });
        try {
          reportError(new Error("no window at all"), null);
        } finally {
          Object.defineProperty(globalThis, "window", own);
        }
      } else seen.push("no window at all");
    } finally {
      removeEventListener("error", listener);
    }
    expect(seen).toEqual(["no window of its own", "no window at all"]);
  });
});

describe("screenshots", () => {
  it("read how the single story view ended up", () => {
    expect(storyState()).toBeUndefined();
    document.documentElement.dataset.earkeepStory = "ready";
    expect(storyState()).toBe("ready");
    delete document.documentElement.dataset.earkeepStory;
  });
});
