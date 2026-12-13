/**
 * The window of one server render: its location, history, navigator and storage, and stand-ins for browser
 * APIs a server has no use for. Each stand-in warns once per render, naming the element that used it.
 */
import { EventTargetImpl } from "./dom/events.ts";
import { CSSStyleDeclaration } from "./dom/css.ts";
import type { CustomElementRegistry, Document, Element } from "./dom/nodes.ts";

/** What a window reports to the render it belongs to. */
export interface WindowHost {
  warn(api: string, what: string): void;
}

export class Location {
  #url: URL;
  readonly #host: WindowHost;

  constructor(url: URL, host: WindowHost) {
    this.#url = url;
    this.#host = host;
  }

  /** Moved by history.pushState() and replaceState(). */
  set url(url: URL) {
    this.#url = url;
  }

  get href() {
    return this.#url.href;
  }
  get origin() {
    return this.#url.origin;
  }
  get protocol() {
    return this.#url.protocol;
  }
  get host() {
    return this.#url.host;
  }
  get hostname() {
    return this.#url.hostname;
  }
  get port() {
    return this.#url.port;
  }
  get pathname() {
    return this.#url.pathname;
  }
  get search() {
    return this.#url.search;
  }
  get hash() {
    return this.#url.hash;
  }

  toString() {
    return this.#url.href;
  }

  assign() {
    this.#host.warn("location.assign()", "the page does not navigate");
  }

  replace() {
    this.#host.warn("location.replace()", "the page does not navigate");
  }

  reload() {
    this.#host.warn("location.reload()", "the page does not navigate");
  }
}

export class History {
  #state: unknown = null;
  readonly #location: Location;

  constructor(location: Location) {
    this.#location = location;
  }

  get state() {
    return this.#state;
  }

  get length() {
    return 1;
  }

  pushState(state: unknown, _title: string, url?: string | URL | null) {
    this.replaceState(state, _title, url);
  }

  replaceState(state: unknown, _title: string, url?: string | URL | null) {
    this.#state = state;
    if (url !== undefined && url !== null) {
      const next = new URL(String(url), this.#location.href);
      if (next.origin !== this.#location.origin) throw new DOMException(`${next.href} is not on this page's origin`, "SecurityError");
      this.#location.url = next;
    }
  }

  back() {}
  forward() {}
  go() {}
}

/** In memory, one per render: what the page stores during it is gone after. */
export class Storage {
  #data = new Map<string, string>();
  readonly #name: string;
  readonly #host: WindowHost;

  constructor(name: string, host: WindowHost) {
    this.#name = name;
    this.#host = host;
  }

  get length() {
    return this.#data.size;
  }

  key(i: number) {
    return [...this.#data.keys()][i] ?? null;
  }

  getItem(key: string) {
    this.#host.warn(this.#name, "it is empty and in memory");
    return this.#data.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.#data.set(key, String(value));
  }

  removeItem(key: string) {
    this.#data.delete(key);
  }

  clear() {
    this.#data.clear();
  }
}

const denied = (host: WindowHost, api: string) => () => {
  host.warn(api, "it is denied, as when permission is refused");
  return Promise.reject(new DOMException("Not allowed during a server render", "NotAllowedError"));
};

export class Navigator {
  readonly userAgent: string;
  readonly language: string;
  readonly languages: readonly string[];
  readonly onLine = true;
  readonly cookieEnabled = true;
  readonly clipboard: Record<string, () => Promise<never>>;
  readonly geolocation: {
    getCurrentPosition(ok: unknown, error?: (e: unknown) => void): void;
    watchPosition(ok: unknown, error?: (e: unknown) => void): number;
    clearWatch(): void;
  };

  constructor(headers: Headers, host: WindowHost) {
    this.userAgent = headers.get("user-agent") ?? "earkeep-ssr";
    this.languages = (headers.get("accept-language") ?? "")
      .split(",")
      .map((l) => l.split(";")[0].trim())
      .filter(Boolean);
    if (!this.languages.length) this.languages = ["en-US"];
    this.language = this.languages[0];
    const clip = denied(host, "navigator.clipboard");
    this.clipboard = { readText: clip, writeText: clip, read: clip, write: clip };
    const refuse = (error?: (e: unknown) => void) => {
      host.warn("navigator.geolocation", "it is denied, as when permission is refused");
      error?.({ code: 1, message: "User denied Geolocation", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    };
    this.geolocation = {
      getCurrentPosition: (_ok, error) => refuse(error),
      watchPosition: (_ok, error) => (refuse(error), 0),
      clearWatch() {},
    };
  }
}

export class Window extends EventTargetImpl {
  readonly document: Document;
  readonly location: Location;
  readonly history: History;
  readonly navigator: Navigator;
  readonly localStorage: Storage;
  readonly sessionStorage: Storage;
  readonly customElements: CustomElementRegistry;
  readonly devicePixelRatio = 1;
  readonly innerWidth = 0;
  readonly innerHeight = 0;
  readonly #host: WindowHost;
  readonly #proxy: Window;

  constructor(document: Document, url: URL, headers: Headers, customElements: CustomElementRegistry, host: WindowHost) {
    super();
    this.#host = host;
    this.document = document;
    this.location = new Location(url, host);
    this.history = new History(this.location);
    this.navigator = new Navigator(headers, host);
    this.localStorage = new Storage("localStorage", host);
    this.sessionStorage = new Storage("sessionStorage", host);
    this.customElements = customElements;
    document.defaultView = this;
    // `window.fetch`, `window.setTimeout`, `window.HTMLElement`: the runtime's globals, as on a page. Its own
    // methods are bound to it: they reach its private state, which a proxy does not have.
    const globals = globalThis as Record<PropertyKey, unknown>;
    this.#proxy = new Proxy(this, {
      get: (target, key) => {
        if (!(key in target)) return globals[key];
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
      has: (target, key) => key in target || key in globals,
    });
    return this.#proxy;
  }

  /** The window as page code sees it, which reaches the runtime's globals too. */
  get window(): Window {
    return this.#proxy;
  }

  get self(): Window {
    return this.#proxy;
  }

  matchMedia(media: string) {
    this.#host.warn("matchMedia()", "no query matches");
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
  }

  requestAnimationFrame(_callback: unknown): number {
    this.#host.warn("requestAnimationFrame()", "it never calls back");
    return 0;
  }

  cancelAnimationFrame(_handle: number) {}

  getComputedStyle(_el: Element) {
    this.#host.warn("getComputedStyle()", "there is no layout, so it has no styles");
    return new CSSStyleDeclaration(
      () => null,
      () => {},
    );
  }

  scrollTo() {}

  scrollBy() {}
}

/** IntersectionObserver and ResizeObserver: nothing is laid out, so they never call back. */
export function observerClass(name: string, warn: (api: string, what: string) => void) {
  return {
    [name]: class {
      constructor(_callback: unknown) {
        warn(name, "it never calls back");
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  }[name];
}

/** Notifications are denied. */
export function notificationClass(warn: (api: string, what: string) => void) {
  const Notification = function Notification() {
    warn("Notification", "it is denied");
    throw new TypeError("Notifications are not allowed during a server render");
  };
  Object.defineProperty(Notification, "permission", { get: () => (warn("Notification", "it is denied"), "denied") });
  Object.defineProperty(Notification, "requestPermission", {
    value: () => (warn("Notification", "it is denied"), Promise.resolve("denied")),
  });
  return Notification;
}
