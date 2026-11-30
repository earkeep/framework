/**
 * Code that runs inside the page during a server render. Each function is sent to the browser as
 * source text, so it must not use anything from outside its own body.
 */

export interface PageOutcome {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Installed as the first script of the page. Tracks pending tasks, records errors with the element
 * path, and installs stand-ins for browser APIs the renderer lacks.
 */
export function installRenderHooks(timeout: number) {
  const w = window as unknown as Record<string, unknown> & Window;
  const errors: string[] = [];
  const warnings: string[] = [];
  const pending = new Set<Promise<unknown>>();
  let failed = false;
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));

  const pathOf = (el: Element | null | undefined): string => {
    const parts: string[] = [];
    for (let n: Node | null | undefined = el; n && n.nodeType === 1;) {
      const e = n as Element;
      parts.unshift(e.localName + (e.id ? `#${e.id}` : ""));
      n = e.parentNode && e.parentNode.nodeType === 11 ? (e.parentNode as ShadowRoot).host : e.parentNode;
    }
    return parts.join(" > ");
  };
  const fail = (message: string) => {
    errors.push(message);
    failed = true;
    finish();
  };

  addEventListener("pending-task", (event) => {
    const complete = (event as Event & { complete?: Promise<unknown> }).complete;
    if (!complete || typeof complete.then !== "function") return;
    pending.add(complete);
    complete.then(
      () => pending.delete(complete),
      (error: unknown) => {
        pending.delete(complete);
        fail(`A pending task failed: ${error instanceof Error ? error.message : String(error)}`);
      },
    );
  });
  addEventListener("error", (event) => {
    const e = event as ErrorEvent & { earkeepElement?: Element };
    if (!(e instanceof ErrorEvent)) return; // a resource that failed to load
    const where = e.earkeepElement ? ` in ${pathOf(e.earkeepElement)}` : "";
    const stack = e.error instanceof Error && e.error.stack ? `\n${e.error.stack}` : "";
    fail(`${e.message}${where}${stack}`);
  });
  addEventListener("unhandledrejection", (event) => {
    const reason = (event as PromiseRejectionEvent).reason;
    fail(`Unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`);
  });

  // Stand-ins for APIs the browser lacks, so the render completes. Each warns once when used.
  const warned = new Set<string>();
  const warn = (api: string, what: string) => {
    if (warned.has(api)) return;
    warned.add(api);
    const el = w.__earkeepCurrent as Element | null | undefined;
    warnings.push(`${api} is not available in the server render; ${what}${el ? ` (used by ${pathOf(el)})` : ""}`);
  };
  const define = (name: string, value: unknown) => {
    if (typeof w[name] === "undefined") Object.defineProperty(w, name, { value, configurable: true, writable: true });
  };
  class NoObserver {
    constructor(_callback: unknown) {
      warn(this.constructor.name, "it never calls back");
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  define("IntersectionObserver", class IntersectionObserver extends NoObserver {});
  define("ResizeObserver", class ResizeObserver extends NoObserver {});
  define("matchMedia", (media: string) => {
    warn("matchMedia()", "no query matches");
    return {
      matches: false,
      media,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    };
  });
  define("requestAnimationFrame", () => {
    warn("requestAnimationFrame()", "it never calls back");
    return 0;
  });
  define("cancelAnimationFrame", () => {});
  for (const name of ["localStorage", "sessionStorage"]) {
    let missing = false;
    try {
      missing = !w[name];
    } catch {
      missing = true;
    }
    if (!missing) continue;
    const data = new Map<string, string>();
    const storage = {
      get length() {
        return data.size;
      },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (k: string) => (warn(name, "it is empty and in memory"), data.get(k) ?? null),
      setItem: (k: string, v: string) => void data.set(k, String(v)),
      removeItem: (k: string) => void data.delete(k),
      clear: () => data.clear(),
    };
    Object.defineProperty(w, name, { value: storage, configurable: true });
  }
  const canvas = (w.HTMLCanvasElement as { prototype?: Record<string, unknown> } | undefined)?.prototype;
  if (canvas && typeof canvas.getContext !== "function") {
    canvas.getContext = () => (warn("canvas.getContext()", "it returns null"), null);
  }
  const nav = navigator as unknown as Record<string, unknown>;
  const denied = (api: string) => () => {
    warn(api, "it is denied, as when permission is refused");
    // Rejected later: Lightpanda reports a rejection as unhandled before the caller can catch it.
    return new Promise((_, reject) => setTimeout(() => reject(new DOMException("Not allowed during a server render", "NotAllowedError"))));
  };
  if (!nav.clipboard) {
    const clipboard = {
      readText: denied("navigator.clipboard"),
      writeText: denied("navigator.clipboard"),
      read: denied("navigator.clipboard"),
      write: denied("navigator.clipboard"),
    };
    Object.defineProperty(nav, "clipboard", { value: clipboard, configurable: true });
  }
  if (!nav.geolocation) {
    const refuse = (error?: (e: unknown) => void) => {
      warn("navigator.geolocation", "it is denied, as when permission is refused");
      error?.({ code: 1, message: "User denied Geolocation", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    };
    Object.defineProperty(nav, "geolocation", {
      value: {
        getCurrentPosition: (_ok: unknown, error?: (e: unknown) => void) => refuse(error),
        watchPosition: (_ok: unknown, error?: (e: unknown) => void) => (refuse(error), 0),
        clearWatch() {},
      },
      configurable: true,
    });
  }
  if (typeof w.Notification === "undefined") {
    const Notification = function Notification() {
      warn("Notification", "it is denied");
      throw new TypeError("Notifications are not allowed during a server render");
    };
    Object.defineProperty(Notification, "permission", { get: () => (warn("Notification", "it is denied"), "denied") });
    Object.defineProperty(Notification, "requestPermission", {
      value: () => (warn("Notification", "it is denied"), Promise.resolve("denied")),
    });
    define("Notification", Notification);
  }

  // Done: the page loaded, every pending task finished, and nothing new started meanwhile.
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => {
    if (document.readyState !== "complete") await new Promise((r) => addEventListener("load", r, { once: true }));
    for (;;) {
      await tick();
      if (pending.size) {
        await Promise.allSettled([...pending]);
        continue;
      }
      await tick();
      if (!pending.size) break;
    }
    finish();
  };
  void settle();
  const timer = setTimeout(() => fail(`The page did not finish rendering within ${timeout} ms (${pending.size} pending tasks)`), timeout);

  w.__earkeepRender = finished.then(() => {
    clearTimeout(timer);
    return { ok: !failed, errors, warnings };
  });
}

/** The outcome the render hooks resolve with, or a failure when they did not run. */
export function renderOutcome(): Promise<PageOutcome> | PageOutcome {
  return (
    (window as unknown as { __earkeepRender?: Promise<PageOutcome> }).__earkeepRender ?? {
      ok: false,
      errors: ["The render hooks did not run"],
      warnings: [],
    }
  );
}

/** How the gallery's single story view ended up: "ready", "error", or undefined while it renders. */
export function storyState(): string | undefined {
  return document.documentElement.dataset.earkeepStory;
}

/** The rendered document as HTML, with shadow roots as declarative shadow DOM. */
export function serializeDocument(strip: string[]): string {
  const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  const RAW = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes", "noscript"]);
  const dropped = new Set<Element>();
  for (const selector of strip) {
    const found = document.querySelectorAll(selector);
    for (let i = 0; i < found.length; i++) dropped.add(found[i]);
  }
  const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&nbsp;");
  const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/ /g, "&nbsp;");

  const children = (parent: Node, rawText: boolean): string => {
    let out = "";
    for (let n = parent.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) out += rawText ? (n as Text).data : escapeText((n as Text).data);
      else if (n.nodeType === 8) out += `<!--${(n as Comment).data}-->`;
      else if (n.nodeType === 1) out += element(n as Element);
    }
    return out;
  };
  const element = (el: Element): string => {
    if (dropped.has(el)) return "";
    const name = el.localName;
    let out = `<${name}`;
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i];
      if (el === document.documentElement && attr.name === "data-earkeep-render") continue;
      out += attr.value === "" ? ` ${attr.name}` : ` ${attr.name}="${escapeAttr(attr.value)}"`;
    }
    out += ">";
    if (VOID.has(name)) return out;
    const root = el.shadowRoot ?? ((el as unknown as Record<symbol, ShadowRoot | undefined>)[Symbol.for("earkeep.shadowRoot")] || null);
    if (root) {
      out += `<template shadowrootmode="${root.mode}"${root.delegatesFocus ? " shadowrootdelegatesfocus" : ""}>`;
      const sheets = root.adoptedStyleSheets ?? [];
      for (let s = 0; s < sheets.length; s++) {
        const sheet = sheets[s];
        // Index loops: Lightpanda's lists are not iterable.
        const rules: string[] = [];
        for (let i = 0; i < sheet.cssRules.length; i++) rules.push(sheet.cssRules[i].cssText);
        out += `<style data-earkeep-style>${rules.join("\n")}</style>`;
      }
      out += children(root, false) + "</template>";
    }
    out += name === "template" ? children((el as HTMLTemplateElement).content, false) : children(el, RAW.has(name));
    return `${out}</${name}>`;
  };
  return `<!DOCTYPE html>${element(document.documentElement)}`;
}
