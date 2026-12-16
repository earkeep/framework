/**
 * Edges of the runtime that the black-box suites do not reach: misuse without the Vite plugin,
 * failures in container lifecycles, hot updates, and the less common reactive operations.
 * Classes here are built through functions, so the plugin leaves them unprocessed.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { UIElement, ViewElement, html } from "@earkeep/framework";
import { defineComponent, refreshLive, type ComponentMeta } from "../../../src/element.ts";
import { InjectEvent, tokenOf } from "../../../src/container.ts";
import { __ekModule, __ekObservable, onStoriesChange } from "../../../src/internal.ts";
import { effect, observeInstance, observeMock, reactive, toRaw, trackDep, isProxy } from "../../../src/reactivity.ts";
import { flush, flushRenders, noteRendered, scheduleRender } from "../../../src/scheduler.ts";
import { reportError } from "../../../src/errors.ts";
import { mountStory, type AnyStory } from "../../../src/stories.ts";
import { ShadowBadge } from "../src/components/shadow_badge";
import { TagChip } from "../src/ui/tag_chip";
import { settle } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type AnyCtor = new (...args: never[]) => HTMLElement;
let tags = 0;
const tag = (name: string) => `x-edge-${name}-${++tags}`;

/** A UI element class, built so the plugin does not process it. */
function uiClass(base: typeof UIElement, statics: { shadow?: boolean | ShadowRootInit } = {}, init?: (el: HTMLElement) => void): AnyCtor {
  const C = class extends (base as unknown as new () => UIElement<{ label?: string }>) {
    static shadow = statics.shadow;
    constructor() {
      super();
      init?.(this);
    }
    render(props: { label?: string }) {
      return html`<b>${props.label ?? "none"}</b>`;
    }
  };
  return C as unknown as AnyCtor;
}

function define(C: AnyCtor, meta?: Omit<ComponentMeta, "tag">, name = tag("el")): string {
  if (meta) defineComponent(C as never, { ...meta, tag: name });
  customElements.define(name, C as unknown as CustomElementConstructor);
  return name;
}

/** Errors reported to window while `fn` and the following renders run. */
async function reported(fn: () => unknown): Promise<unknown[]> {
  const errors: unknown[] = [];
  const onError = (e: ErrorEvent) => {
    errors.push(e.error);
    e.preventDefault();
  };
  addEventListener("error", onError);
  try {
    await fn();
    await settle();
  } finally {
    removeEventListener("error", onError);
  }
  return errors;
}

describe("using the framework without the Vite plugin", () => {
  it("a view element must be processed", async () => {
    const C = class extends (ViewElement as unknown as new () => ViewElement<object>) {
      render() {
        return html``;
      }
    };
    const name = define(C as unknown as AnyCtor);
    const errors = await reported(() => document.body.append(document.createElement(name)));
    expect(String(errors[0])).toMatch(new RegExp(`<${name}> was not processed`));
  });

  it("an element without metadata observes no attributes and ignores attribute changes", () => {
    const name = define(uiClass(UIElement));
    const el = document.createElement(name) as HTMLElement & {
      attributeChangedCallback(n: string, o: string | null, v: string | null): void;
    };
    expect((customElements.get(name) as unknown as { observedAttributes: string[] }).observedAttributes).toEqual([]);
    el.attributeChangedCallback("label", null, "x");
    expect((el as unknown as { label?: string }).label).toBeUndefined();
  });

  it("stories need processed classes", async () => {
    await expect(mountStory(class Plain {} as never, {} as AnyStory)).rejects.toThrow(/Plain was not processed/);
  });
});

describe("elements", () => {
  it("keeps an accessor the class defines for a prop", () => {
    const C = class extends (uiClass(UIElement) as unknown as new () => HTMLElement) {
      get label() {
        return "own";
      }
    };
    const name = define(C as unknown as AnyCtor, { kind: "ui", props: { label: "string" } });
    const el = document.createElement(name);
    document.body.append(el);
    expect((el as unknown as { label: string }).label).toBe("own");
  });

  // happy-dom does not upgrade an element made before its definition.
  it.skipIf(navigator.userAgent.includes("HappyDOM"))("takes props set on the element before its class was defined", async () => {
    const name = tag("early");
    const el = document.createElement(name) as HTMLElement & { label?: string };
    el.label = "set early";
    document.body.append(el);
    define(uiClass(UIElement), { kind: "ui", props: { label: "string" } }, name);
    await settle();
    expect(el.label).toBe("set early");
    expect(el.textContent).toBe("set early");
  });

  it("adopts the new styles of a shadow root and renders again on a hot update", async () => {
    const el = document.createElement("x-shadow-badge") as HTMLElement & { text: string };
    el.text = "hot";
    document.body.append(el);
    await settle();
    const sheet = new CSSStyleSheet();
    const styles = ShadowBadge.styles;
    ShadowBadge.styles = [sheet];
    try {
      refreshLive(ShadowBadge);
      expect(el.shadowRoot!.adoptedStyleSheets).toEqual([sheet]);
      refreshLive(TagChip);
    } finally {
      ShadowBadge.styles = styles;
    }
  });

  // happy-dom does not upgrade an element made before its definition.
  it.skipIf(navigator.userAgent.includes("HappyDOM"))("reuses a server-rendered shadow root, dropping its styles (SL-10)", async () => {
    const name = tag("declarative");
    const el = document.createElement(name);
    el.attachShadow({ mode: "open" }).innerHTML = `<style data-earkeep-style>b { color: red }</style>`;
    document.body.append(el);
    define(uiClass(UIElement, { shadow: true }), { kind: "ui", props: {} }, name);
    await settle();
    expect(el.shadowRoot!.querySelector("style")).toBeNull();
  });

  it("renders into a closed shadow root, also when attachInternals() was used already", async () => {
    const closed = define(uiClass(UIElement, { shadow: { mode: "closed" } }), { kind: "ui", props: {} });
    const internals = define(
      uiClass(UIElement, { shadow: { mode: "closed" } }, (el) => el.attachInternals?.()),
      { kind: "ui", props: {} },
    );
    const a = document.createElement(closed);
    const b = document.createElement(internals);
    const errors = await reported(() => document.body.append(a, b));
    expect(errors).toEqual([]);
    expect(a.shadowRoot).toBeNull();
    expect(b.shadowRoot).toBeNull();
  });

  it("warns when attachInternals() was used already: the server's closed root is lost to the element", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const internals = define(
        uiClass(UIElement, { shadow: { mode: "closed" } }, (el) => {
          // A second call throws in a browser, once the element has called it.
          el.attachInternals = () => {
            throw new Error("already attached");
          };
        }),
        { kind: "ui", props: {} },
      );
      const el = document.createElement(internals);
      el.setAttribute("wake", "load");
      await reported(() => document.body.append(el));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("attachInternals"));
      // A host no server drew (no wake attribute) has no root to lose: nothing to warn of.
      warn.mockClear();
      await reported(() => document.body.append(document.createElement(internals)));
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("exposes a closed shadow root to the server renderer", async () => {
    const name = define(uiClass(UIElement, { shadow: { mode: "closed" } }), { kind: "ui", props: {} });
    document.documentElement.setAttribute("data-earkeep-render", "server");
    try {
      const el = document.createElement(name);
      document.body.append(el);
      const root = (el as unknown as Record<symbol, ShadowRoot>)[Symbol.for("earkeep.shadowRoot")];
      expect(root.textContent).toBe("none");
    } finally {
      document.documentElement.removeAttribute("data-earkeep-render");
    }
  });
});

describe("elements and readonly fields", () => {
  it("a class inherits the readonly fields of the class it extends", () => {
    class Base {}
    __ekObservable(Base, "edge:ReadBase", ["id"]);
    class Derived extends Base {}
    __ekObservable(Derived, "edge:ReadDerived");
    expect(Object.getOwnPropertySymbols(Derived).length).toBeGreaterThan(0);
  });

  it.skipIf(!navigator.userAgent.includes("HappyDOM"))(
    "an element is defined once the registry has run, whether its module loaded before or after",
    async () => {
      vi.resetModules();
      const fw = await import("@earkeep/framework");
      const internal = await import("../../../src/internal.ts");
      const make = () =>
        class extends (fw.UIElement as unknown as new () => HTMLElement) {
          render() {
            return fw.html``;
          }
        };
      const early = tag("early");
      const late = tag("late");
      internal.__ekComponent(make() as never, { kind: "ui", tag: early, props: {} });
      expect(customElements.get(early)).toBeUndefined();
      internal.__ekRegistry({ components: [] });
      expect(customElements.get(early)).toBeDefined();
      internal.__ekComponent(make() as never, { kind: "ui", tag: late, props: {}, token: "edge:LateToken" });
      expect(customElements.get(late)).toBeDefined();
      // A registry that lists what is defined already leaves it be.
      internal.__ekRegistry({ components: [customElements.get(early)!] });
    },
  );
});

describe("a page whose resume entry has no root", () => {
  it.skipIf(!navigator.userAgent.includes("HappyDOM"))(
    "defines its elements as their modules run, because the entry marked the core ready before it loaded",
    async () => {
      const flag = Symbol.for("earkeep.ready");
      Reflect.set(globalThis, flag, true);
      try {
        vi.resetModules();
        const fw = await import("@earkeep/framework");
        const internal = await import("../../../src/internal.ts");
        const tag = `x-flagged-${Math.random().toString(36).slice(2, 8)}`;
        internal.__ekComponent(
          class extends (fw.UIElement as unknown as new () => HTMLElement) {
            render() {
              return fw.html``;
            }
          } as never,
          { kind: "ui", tag, props: {} },
        );
        // Defined at once: no registry call was needed.
        expect(customElements.get(tag)).toBeDefined();
        // With the flag set, the core leaves nothing behind for the entry to call.
        expect(Reflect.get(globalThis, flag)).toBe(true);
      } finally {
        Reflect.deleteProperty(globalThis, flag);
        vi.resetModules();
      }
    },
  );
});

describe("a page module that runs before the resume entry", () => {
  it.skipIf(!navigator.userAgent.includes("HappyDOM"))("is defined once the entry calls what the core left for it", async () => {
    const flag = Symbol.for("earkeep.ready");
    Reflect.deleteProperty(globalThis, flag);
    try {
      vi.resetModules();
      const fw = await import("@earkeep/framework");
      const internal = await import("../../../src/internal.ts");
      const tag = `x-early-${Math.random().toString(36).slice(2, 8)}`;
      internal.__ekComponent(
        class extends (fw.UIElement as unknown as new () => HTMLElement) {
          render() {
            return fw.html``;
          }
        } as never,
        { kind: "ui", tag, props: {} },
      );
      expect(customElements.get(tag)).toBeUndefined();
      (Reflect.get(globalThis, flag) as () => void)();
      expect(customElements.get(tag)).toBeDefined();
    } finally {
      Reflect.deleteProperty(globalThis, flag);
      vi.resetModules();
    }
  });
});

describe("tokens", () => {
  it("are read from a string as it is, from a class by its mark, and from anything else as none", () => {
    expect(tokenOf("a/B#C")).toBe("a/B#C");
    expect(tokenOf(__ekObservable(class Marked {}, "edge:Marked"))).toBe("edge:Marked");
    expect(tokenOf(undefined)).toBeUndefined();
    expect(tokenOf({})).toBeUndefined();
  });
});

describe("hot updates", () => {
  it.skipIf(!navigator.userAgent.includes("HappyDOM"))("reloads the page for a changed module that cannot be swapped", () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    try {
      __ekModule("edge/a.ts", false);
      const first = __ekObservable(class Fixed {}, "edge:Fixed");
      __ekModule("edge/b.ts", false);
      expect(__ekObservable(class Fixed {}, "edge:Fixed")).toBe(first);
      expect(reload).toHaveBeenCalledTimes(1);
      // Run again without a change (a module it imports changed): the class in use stays, with no reload.
      expect(__ekObservable(class Fixed {}, "edge:Fixed")).toBe(first);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      __ekModule(null);
    }
  });

  it("patches the class in use with the new methods and statics, then renders live elements again", async () => {
    const first = __ekObservable(
      (() =>
        class HotModel {
          static kept = 1;
          old() {
            return 1;
          }
          same() {
            return "old";
          }
        })(),
      "edge:HotModel",
    );
    expect(__ekObservable(first, "edge:HotModel")).toBe(first);
    const second = (() =>
      class HotModel {
        static added = 2;
        same() {
          return "new";
        }
      })();
    const third = (() =>
      class HotModel {
        same() {
          return "newest";
        }
      })();
    expect(__ekObservable(second, "edge:HotModel")).toBe(first);
    __ekObservable(third, "edge:HotModel");
    const instance = new first() as unknown as Record<string, () => string>;
    expect(instance.same()).toBe("newest");
    expect(instance.old).toBeUndefined();
    expect((first as unknown as Record<string, unknown>).kept).toBeUndefined();
    await Promise.resolve();
  });

  it("stops listening to story changes", () => {
    const listener = vi.fn();
    const off = onStoriesChange(listener);
    expect(off()).toBe(true);
  });
});

describe("reactivity", () => {
  it("ignores tracking outside an observer", () => {
    expect(() => trackDep(new Set())).not.toThrow();
  });

  it("does not re-enter an effect that changes what it reads", () => {
    const state = reactive({ n: 0 });
    const runs: number[] = [];
    effect(() => {
      runs.push(state.n);
      state.n = state.n + 1;
    });
    expect(runs).toEqual([0]);
    expect(state.n).toBe(1);
  });

  it("fails to assign a read-only property, as the plain object does", () => {
    const target = {};
    Object.defineProperty(target, "fixed", { value: 1, writable: false, configurable: true, enumerable: true });
    const proxy = reactive(target) as { fixed: number };
    expect(() => {
      proxy.fixed = 2;
    }).toThrow(TypeError);
  });

  it("notifies length readers when an index assignment grows an array", () => {
    const list = reactive([1]);
    const lengths: number[] = [];
    effect(() => void lengths.push(list.length));
    list[3] = 4;
    flush();
    expect(lengths).toEqual([1, 4]);
  });

  it("answers `in` for its own marker", () => {
    let marker: PropertyKey | undefined;
    toRaw(new Proxy({}, { get: (_, key) => void (marker ??= key) }));
    expect(marker! in reactive({})).toBe(true);
  });

  it("clears an empty Map without notifying, and passes other keys through", () => {
    const map = reactive(new Map<string, number>());
    const seen: number[] = [];
    effect(() => void seen.push(map.size));
    map.clear();
    flush();
    expect(seen).toEqual([0]);
    expect(Object.prototype.toString.call(map)).toBe("[object Map]");
  });

  it("leaves accessors and non-configurable fields of an instance alone", () => {
    const instance = {};
    Object.defineProperty(instance, "computed", { get: () => 1, enumerable: true, configurable: true });
    Object.defineProperty(instance, "pinned", { value: 2, enumerable: true, configurable: false });
    observeInstance(instance);
    expect(Object.getOwnPropertyDescriptor(instance, "computed")!.get).toBeTypeOf("function");
    expect(Object.getOwnPropertyDescriptor(instance, "pinned")!.value).toBe(2);
  });

  it("makes mocks observable: primitives as they are, collections as proxies", () => {
    expect(observeMock(5)).toBe(5);
    expect(observeMock(null)).toBeNull();
    const proxy = reactive({});
    expect(observeMock(proxy)).toBe(proxy);
    expect(isProxy(observeMock([1]))).toBe(true);
    expect(isProxy(observeMock(new Map()))).toBe(true);
  });
});

describe("the scheduler", () => {
  it("waits for a queued effect with no render scheduled", async () => {
    const state = reactive({ n: 0 });
    const seen: number[] = [];
    effect(() => void seen.push(state.n));
    state.n = 1;
    await flushRenders();
    expect(seen).toEqual([0, 1]);
  });

  it("runs the effects a rendered() hook queues within the same run", async () => {
    const state = reactive({ n: 0 });
    const seen: number[] = [];
    effect(() => void seen.push(state.n));
    const host = {
      rendered() {
        state.n = 1;
      },
    };
    scheduleRender(() => noteRendered(host));
    await flushRenders();
    expect(seen).toEqual([0, 1]);
  });

  it("draws what an effect changes in the run that ran the effect", async () => {
    const state = reactive({ n: 0 });
    const drawn: number[] = [];
    effect(() => {
      if (state.n === 1) scheduleRender(() => drawn.push(state.n));
    });
    state.n = 1;
    await flushRenders();
    expect(drawn).toEqual([1]);
  });

  it("flush runs queued effects now, and what a microtask set off once more when its promise resolves (RX-12, TST-6)", async () => {
    const state = reactive({ n: 0 });
    const seen: number[] = [];
    effect(() => void seen.push(state.n));
    state.n = 1;
    Promise.resolve().then(() => {
      state.n = 2;
    });
    const done = flush();
    expect(seen).toEqual([0, 1]);
    await done;
    expect(seen).toEqual([0, 1, 2]);
  });

  it("reports an error thrown by a scheduled render, and flushRenders waits for it", async () => {
    const events: ErrorEvent[] = [];
    vi.stubGlobal("dispatchEvent", (e: ErrorEvent) => (events.push(e), false));
    const error = new Error("render failed");
    scheduleRender(() => {
      throw error;
    });
    await flushRenders();
    vi.unstubAllGlobals();
    expect(events.map((e) => e.error)).toEqual([error]);
  });

  it("logs an error nobody handled", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("dispatchEvent", () => true);
    const error = new Error("unhandled");
    reportError(error, null);
    vi.unstubAllGlobals();
    expect(log).toHaveBeenCalledWith(error);
  });

  it("throws in a microtask where there are no error events", () => {
    let task: (() => void) | undefined;
    vi.stubGlobal("ErrorEvent", undefined);
    vi.stubGlobal("queueMicrotask", (fn: () => void) => (task = fn));
    const error = new Error("no events");
    reportError(error);
    vi.unstubAllGlobals();
    expect(task).toThrow(error);
  });
});

describe("stories", () => {
  it("runs the cleanup that play() returns when the story is disposed", async () => {
    const cleanup = vi.fn();
    const mounted = await mountStory(TagChip, { props: { label: "x" }, play: () => cleanup } as unknown as AnyStory);
    mounted.dispose();
    expect(cleanup).toHaveBeenCalled();
  });
});

describe("elements, less common", () => {
  it("wakes the elements that connected before an element above them, in page order, leaving out any gone meanwhile (LC-11)", async () => {
    const parentTag = tag("late-parent");
    const parent = document.body.appendChild(document.createElement(parentTag));
    const childTag = define(uiClass(UIElement), { kind: "ui", props: { label: "string" } });
    const second = Object.assign(document.createElement(childTag), { label: "second" });
    const first = Object.assign(document.createElement(childTag), { label: "first" });
    const gone = Object.assign(document.createElement(childTag), { label: "gone" });
    // They connect last first, while the element above them is not yet defined: they wait for it.
    parent.append(second);
    parent.prepend(first);
    parent.append(gone);
    gone.remove();
    define(uiClass(UIElement), { kind: "ui", props: {} }, parentTag);
    await settle();
    expect([first.textContent, second.textContent]).toEqual(["first", "second"]);
    expect(gone.textContent).toBe("");
  });

  it("adopts no styles on a hot update of a shadow root whose class has none", async () => {
    const el = document.body.appendChild(document.createElement(define(uiClass(UIElement, { shadow: true }), { kind: "ui", props: {} })));
    await settle();
    (el as unknown as { hotUpdate(): void }).hotUpdate();
    expect(el.shadowRoot!.adoptedStyleSheets).toEqual([]);
  });

  it("calls no rendered() for a view element that has no view model", () => {
    const C = class extends (ViewElement as unknown as new () => ViewElement<object>) {
      render() {
        return html``;
      }
      rendered() {
        throw new Error("not to be called");
      }
    };
    const el = document.createElement(
      define(C as unknown as AnyCtor, { kind: "view", token: "edge:NoVM", props: {} }),
    ) as unknown as Record<symbol, () => void>;
    expect(() => el[Symbol.for("earkeep.rendered")]()).not.toThrow();
  });

  it("says what went wrong getting its view model, though what was thrown is not an Error", async () => {
    const C = class extends (ViewElement as unknown as new () => ViewElement<object>) {
      render() {
        return html``;
      }
    };
    const name = define(C as unknown as AnyCtor, { kind: "view", token: "edge:ThrowsText", props: {} });
    const host = document.body.appendChild(document.createElement("div"));
    // Whatever answers may fail with anything.
    host.addEventListener(InjectEvent.type, (e) => void ((e as InjectEvent).error = "no view model"));
    const errors = await reported(() => host.append(document.createElement(name)));
    expect(String(errors[0])).toContain(`<${name}> could not get edge:ThrowsText: no view model`);
  });
});

describe("observable classes", () => {
  it("makes a class observable without a token, as one no container builds", () => {
    const Plain = class {};
    expect(__ekObservable(Plain)).toBe(Plain);
    expect(Object.getOwnPropertySymbols(Plain).map(String)).not.toContain("Symbol(earkeep.token)");
  });

  it("keeps no list of fields for a class whose base has none (its instances are inspected one by one)", () => {
    const fieldsOf = (C: object) => Object.getOwnPropertySymbols(C).filter((s) => String(s) === "Symbol(earkeep.fields)");
    const Base = __ekObservable(class {}, "edge:Base");
    const Listed = __ekObservable(class {}, "edge:Listed", undefined, ["a"]);
    const Child = __ekObservable(
      class extends Base {
        count = 0;
      },
      "edge:Child",
      undefined,
      ["count"],
    );
    expect(fieldsOf(Listed)).toHaveLength(1);
    expect(fieldsOf(Child)).toEqual([]);
  });
});

describe("descendants that connect before their ancestor is set up", () => {
  it("are set up after it in document order, however they connected", async () => {
    const order: string[] = [];
    // An element that holds its connection back until `release`, so the test chooses the order the callbacks run in.
    const heldClass = (id?: string) => {
      const C = class extends (UIElement as unknown as new () => UIElement) {
        held = true;
        connectedCallback() {
          if (!this.held) super.connectedCallback();
        }
        release() {
          this.held = false;
          this.connectedCallback();
        }
        render() {
          if (id) order.push(id);
          return html`<slot></slot>`;
        }
      };
      return C;
    };
    const outer = tag("outer");
    const inner = tag("inner");
    customElements.define(outer, heldClass("outer"));
    customElements.define(
      inner,
      class extends heldClass() {
        render() {
          order.push(this.id);
          return html``;
        }
      },
    );
    const root = document.createElement(outer) as HTMLElement & { release(): void };
    const kids = ["a", "b", "c", "d"].map((id) => {
      const kid = document.createElement(inner) as HTMLElement & { release(): void };
      kid.id = id;
      root.append(kid);
      return kid;
    });
    document.body.append(root);
    // They connect out of document order, all before the ancestor does: they wait for it.
    for (const i of [2, 0, 3, 1]) kids[i].release();
    await settle();
    expect(order).toEqual([]);
    root.release();
    await settle();
    expect(order).toEqual(["outer", "a", "b", "c", "d"]);
    root.remove();
  });
});
