/**
 * What lets a server render several pages at once in one process (@earkeep/framework-ssr): a render queue per
 * page, element modules every page waits for, snapshots of the page's own overlays, errors at the element's
 * own window.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { effect, reactive } from "../../../src/reactivity.ts";
import { flushNow, flushRenders, scheduleRender } from "../../../src/scheduler.ts";
import { reportError } from "../../../src/errors.ts";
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

const documentConfigurable = Object.getOwnPropertyDescriptor(globalThis, "document")?.configurable ?? false;

describe("effects", () => {
  const RUN = Symbol.for("earkeep.run");
  type Entering = Document & { [RUN]?: (run: () => void) => void };

  /** A document whose run records where it is while it runs. */
  function enterable(name: string, entered: string[]) {
    const doc = document.implementation.createHTMLDocument(name) as Entering;
    doc[RUN] = (run) => {
      entered.push(name);
      try {
        run();
      } finally {
        entered.pop();
      }
    };
    return doc;
  }

  const own = Object.getOwnPropertyDescriptor(globalThis, "document")!;
  const use = (doc: Document) => Object.defineProperty(globalThis, "document", { value: doc, configurable: true });

  // A browser's document cannot be taken away, so there the tests below cannot swap it.
  it.skipIf(!documentConfigurable)("run in the document they were made in, whichever write reaches them first", async () => {
    const entered: string[] = [];
    const docs = [enterable("a", entered), enterable("b", entered)];
    const shared = reactive({ n: 0 });
    const saw: string[] = [];
    const stops: (() => void)[] = [];
    try {
      // Made under each page's document; the effect remembers it. One more where the document has no way in.
      for (const [i, doc] of docs.entries()) {
        use(doc);
        stops.push(effect(() => void (shared.n && saw.push(`${"ab"[i]}:${entered.join()}`))));
      }
      Object.defineProperty(globalThis, "document", own);
      stops.push(effect(() => void (shared.n && saw.push(`plain:${entered.join()}`))));
      // Written outside every page: the microtask that drains it carries no page.
      shared.n = 1;
      await flushRenders();
    } finally {
      Object.defineProperty(globalThis, "document", own);
      for (const stop of stops) stop();
    }
    expect(saw.sort()).toEqual(["a:a", "b:b", "plain:"]);
  });

  it.skipIf(!documentConfigurable)("run in their own document when another's run drains the queue", () => {
    const entered: string[] = [];
    const docs = [enterable("a", entered), enterable("b", entered)];
    const shared = reactive({ n: 0 });
    const saw: string[] = [];
    const stops: (() => void)[] = [];
    try {
      for (const [i, doc] of docs.entries()) {
        use(doc);
        stops.push(effect(() => void (shared.n && saw.push(`${"ab"[i]}:${entered.join()}`))));
      }
      Object.defineProperty(globalThis, "document", own);
      stops.push(effect(() => void (shared.n && saw.push(`plain:${entered.join()}`))));
      shared.n = 1;
      // A run of page a's, with no microtask in between, drains all three: each goes through its own context.
      use(docs[0]);
      flushNow();
    } finally {
      Object.defineProperty(globalThis, "document", own);
      for (const stop of stops) stop();
    }
    // b's effect was entered through b's own run, not run inside a's; the one with no document runs as it is.
    expect(saw.sort()).toEqual(["a:a", "b:b", "plain:"]);
  });

  it.skipIf(!documentConfigurable)("run the others when a document cannot be entered, and queue the one it held again", async () => {
    const entered: string[] = [];
    const broken = enterable("broken", entered);
    let ok = false;
    broken[RUN] = (run) => {
      if (!ok) throw new Error("cannot enter");
      run();
    };
    const shared = reactive({ n: 0 });
    const saw: string[] = [];
    const stops: (() => void)[] = [];
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => {
      errors.push(e.error);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
      use(broken);
      stops.push(effect(() => void (shared.n && saw.push("broken"))));
      Object.defineProperty(globalThis, "document", own);
      stops.push(effect(() => void (shared.n && saw.push("plain"))));
      shared.n = 1;
      await flushRenders();
      expect(saw).toEqual(["plain"]);
      expect((errors[0] as Error).message).toBe("cannot enter");
      // Not lost: the effect that did not run is queued again by the next change.
      ok = true;
      shared.n = 2;
      await flushRenders();
      expect(saw).toEqual(["plain", "broken", "plain"]);
    } finally {
      window.removeEventListener("error", onError);
      Object.defineProperty(globalThis, "document", own);
      for (const stop of stops) stop();
    }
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
