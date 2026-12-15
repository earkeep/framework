/** The overlay runtime on specs written by hand (what the plugin writes for a view): the edges a built app cannot reach,
 * since the plugin refuses a cycle or a missing provider before any code runs. */
import { describe, it, expect } from "vitest";
import { Overlay, type OverlayDep, type OverlayMember, type OverlaySpec } from "../../../src/overlay.ts";
import { InjectEvent, type Token } from "../../../src/container.ts";
import { STATE_ID } from "../../../src/server_render.ts";
import { overlayFilesOf } from "../../../src/server_protocol.ts";
import { effect, reactive, watch } from "../../../src/reactivity.ts";
import { flush } from "../../../src/scheduler.ts";
import { settle } from "./helpers";

const member = (name: string, deps: OverlayDep[] = [], extra: Partial<OverlayMember> = {}): OverlayMember => ({
  token: `spec#${name}`,
  label: name,
  kind: "class",
  provides: [`spec#${name}`],
  module: 0,
  name,
  deps,
  ...extra,
});
const token = (name: string): OverlayDep => ({ kind: "token", token: `spec#${name}` });

function overlayOf(exports: Record<string, unknown>, members: OverlayMember[], files: string[] = []) {
  const spec: OverlaySpec = { imports: [() => Promise.resolve(exports)], files, members };
  const parent = document.createElement("div");
  document.body.append(parent);
  const host = document.createElement("x-spec");
  parent.append(host);
  return { overlay: new Overlay(host, spec), host, parent };
}

const errorsDuring = async (fn: () => Promise<void>) => {
  const errors: unknown[] = [];
  const on = (e: ErrorEvent) => (e.preventDefault(), void errors.push(e.error));
  window.addEventListener("error", on);
  try {
    await fn();
  } finally {
    window.removeEventListener("error", on);
  }
  return errors.map((e) => (e instanceof Error ? e.message : String(e)));
};

describe("an overlay of a hand-written spec", () => {
  it("refuses a cycle, naming it and the way out (DI-7)", async () => {
    class A {
      constructor(readonly b: unknown) {}
    }
    class B {
      constructor(readonly a: unknown) {}
    }
    const { overlay } = overlayOf({ A, B }, [member("A", [token("B")]), member("B", [token("A")])]);
    await overlay.whenStarted();
    expect(() => overlay.resolve("spec#A")).toThrow("Dependency cycle: A → B → A. Inject Lazy<T> to break it.");
  });

  it("makes instances with a Factory, each for the props it is given, and a Lazy that is made on first use (DI-19, DI-20)", async () => {
    class Item {
      constructor(readonly props: { n: number }) {}
    }
    class Maker {
      constructor(
        readonly make: { create(p: object): Item },
        readonly later: { get(): Item },
      ) {}
    }
    class Late {}
    const { overlay } = overlayOf({ Item, Maker, Late }, [
      member("Item", [{ kind: "props" }]),
      member("Maker", [
        { kind: "factory", token: "spec#Item" },
        { kind: "lazy", token: "spec#Late" },
      ]),
      member("Late"),
    ]);
    await overlay.whenStarted();
    const maker = overlay.resolve("spec#Maker") as Maker;
    expect(maker.make.create({ n: 1 }).props.n).toBe(1);
    expect(maker.make.create({ n: 2 }).props.n).toBe(2);
    expect(maker.later.get()).toBeInstanceOf(Late);
    expect(maker.later.get()).toBe(maker.later.get());
  });

  it("says what a Factory needs when nothing on the path provides it", async () => {
    class Maker {
      constructor(readonly make: unknown) {}
    }
    const { overlay } = overlayOf({ Maker }, [member("Maker", [{ kind: "factory", token: "spec#Nowhere" }])]);
    await overlay.whenStarted();
    expect(() => overlay.resolve("spec#Maker")).toThrow("Maker needs Factory<Nowhere>, which nothing on the path provides.");
  });

  it("reports a start() that throws or rejects, as the service's own failure, and goes on (LC-4)", async () => {
    class Sync {
      start() {
        throw new Error("boom");
      }
    }
    class Async {
      async start() {
        throw "later";
      }
    }
    const { overlay } = overlayOf({ Sync, Async }, [member("Sync"), member("Async")]);
    await overlay.whenStarted();
    const errors = await errorsDuring(async () => {
      overlay.resolve("spec#Sync");
      overlay.resolve("spec#Async");
      await overlay.whenStarted();
    });
    expect(errors).toEqual(["Sync.start() failed: boom", "Async.start() failed: later"]);
  });

  it("reports what a service's stop() throws, and stops the rest", async () => {
    const log: string[] = [];
    class First {
      stop() {
        log.push("first");
      }
    }
    class Second {
      start() {}
      stop() {
        throw new Error("no stop");
      }
    }
    const { overlay } = overlayOf({ First, Second }, [member("First"), member("Second")]);
    await overlay.whenStarted();
    overlay.resolve("spec#First");
    overlay.resolve("spec#Second");
    const errors = await errorsDuring(() => overlay.dispose());
    expect(errors).toEqual(["no stop"]);
    // First has no start(): never started, so never stopped.
    expect(log).toEqual([]);
    await overlay.dispose();
  });

  it("reports an eager service that cannot be made, and holds a function's plain result", async () => {
    class Eager {
      constructor() {
        throw new Error("cannot make");
      }
    }
    const label = () => "plain";
    const errors = await errorsDuring(async () => {
      const { overlay } = overlayOf({ Eager, label }, [member("Eager", [], { eager: true }), member("label", [], { kind: "fn" })]);
      await overlay.whenStarted();
      expect(overlay.resolve("spec#label")).toBe("plain");
    });
    expect(errors).toEqual(["cannot make"]);
  });

  it("writes the snapshot of what it holds under its path, and restores from it", async () => {
    class Counter {
      n = 0;
      snapshot() {
        return { n: 5 };
      }
      restore(state: { n: number }) {
        this.n = state.n;
      }
    }
    const first = overlayOf({ Counter }, [member("Counter")]);
    await first.overlay.whenStarted();
    first.overlay.resolve("spec#Counter");
    const into: Record<string, unknown> = {};
    first.overlay.snapshots(into);
    expect(into).toEqual({ "x-spec[0]::spec#Counter": { n: 5 } });
    first.parent.remove();

    const script = document.createElement("script");
    script.id = STATE_ID;
    script.setAttribute("type", "application/json");
    script.textContent = JSON.stringify({ "x-spec[0]::spec#Counter": { n: 9 } });
    document.body.append(script);
    const second = overlayOf({ Counter }, [member("Counter")]);
    await second.overlay.whenStarted();
    expect((second.overlay.resolve("spec#Counter") as Counter).n).toBe(9);
  });

  it("answers an injection from a view below, as a promise until it is loaded", async () => {
    class Thing {}
    const { overlay, host } = overlayOf({ Thing }, [member("Thing")]);
    const child = document.createElement("div");
    host.append(child);
    const event = new InjectEvent("spec#Thing" as Token, child as HTMLElement);
    child.dispatchEvent(event);
    expect(event.pending).toBeInstanceOf(Promise);
    expect(await event.pending).toBeInstanceOf(Thing);
    await settle();
    const again = new InjectEvent("spec#Thing" as Token, child as HTMLElement);
    child.dispatchEvent(again);
    expect(again.instance).toBe(await event.pending);
    void overlay;
  });

  it("makes its path from its parent overlay and its place among its siblings", async () => {
    class Thing {}
    const outer = overlayOf({ Thing }, [member("Thing")]);
    const spec: OverlaySpec = { imports: [() => Promise.resolve({ Thing })], files: [], members: [member("Thing")] };
    outer.host.append(document.createElement("x-spec"));
    const inner = document.createElement("x-spec");
    outer.host.append(inner);
    const nested = new Overlay(inner, spec);
    expect(nested.parent).toBe(outer.overlay);
    expect(nested.path).toBe("x-spec[0]/x-spec[1]");
  });

  it("tells a server render when it has loaded and started, and lists its modules for the preload", async () => {
    document.documentElement.setAttribute("data-earkeep-render", "server");
    class Started {
      started = false;
      async start() {
        await Promise.resolve();
        this.started = true;
      }
    }
    const spec: OverlaySpec = { imports: [() => Promise.resolve({ Started })], files: ["src/a.services.ts"], members: [member("Started")] };
    const parent = document.createElement("div");
    document.body.append(parent);
    const tasks: Promise<void>[] = [];
    parent.addEventListener("pending-task", (e) => tasks.push((e as unknown as { complete: Promise<void> }).complete));
    const host = document.createElement("x-spec");
    parent.append(host);
    const overlay = new Overlay(host, spec);
    expect(tasks).toHaveLength(1);
    await tasks[0];
    const files = overlayFilesOf(document);
    expect([...files!]).toContain("src/a.services.ts");
    expect(overlay).toBeDefined();
  });

  it("lists the modules of a second overlay of the same page in the same set, and writes no state once the render is over", async () => {
    document.documentElement.setAttribute("data-earkeep-render", "server");
    class Plain {}
    const tasks: Promise<void>[] = [];
    document.body.addEventListener("pending-task", (e) => tasks.push((e as unknown as { complete: Promise<void> }).complete));
    overlayOf({ Plain }, [member("Plain")], ["src/b.services.ts"]);
    overlayOf({ Plain }, [member("Plain")], ["src/c.services.ts"]);
    // The render is over before the overlays have started: nothing is written.
    document.documentElement.removeAttribute("data-earkeep-render");
    await Promise.all(tasks);
    expect(document.getElementById(STATE_ID)).toBeNull();
    const files = overlayFilesOf(document)!;
    expect([...files]).toEqual(expect.arrayContaining(["src/b.services.ts", "src/c.services.ts"]));
  });

  it("does not answer for what it does not hold, and passes on the error of a holder above it", async () => {
    class Thing {}
    const { host, parent } = overlayOf({ Thing }, [member("Thing")]);
    parent.addEventListener(InjectEvent.type, (e) => {
      (e as InjectEvent).error = new Error("the holder above failed");
      e.stopPropagation();
    });
    const child = document.createElement("div");
    host.append(child);
    const other = new InjectEvent("spec#Other" as Token, child as HTMLElement);
    child.dispatchEvent(other);
    expect(other.error).toBeInstanceOf(Error);
    class Needy {
      constructor(readonly other: unknown) {}
    }
    const second = overlayOf({ Needy }, [member("Needy", [token("Other")])]);
    second.parent.addEventListener(InjectEvent.type, (e) => {
      (e as InjectEvent).error = new Error("the holder above failed");
      e.stopPropagation();
    });
    await second.overlay.whenStarted();
    expect(() => second.overlay.resolve("spec#Needy")).toThrow("the holder above failed");
  });

  it("passes a plain value on as it is, to a service that takes it or its Started", async () => {
    class Reader {
      constructor(
        readonly label: string,
        readonly ready: { instance: unknown; started: Promise<void> },
      ) {}
    }
    const label = () => "plain";
    const { overlay } = overlayOf({ label, Reader }, [
      member("label", [], { kind: "fn" }),
      member("Reader", [token("label"), { kind: "started", token: "spec#label" }]),
    ]);
    await overlay.whenStarted();
    const reader = overlay.resolve("spec#Reader") as Reader;
    expect(reader.label).toBe("plain");
    expect(reader.ready.instance).toBe("plain");
    await reader.ready.started;
  });

  it("writes only the state of the overlays of its own page", async () => {
    class Counter {
      snapshot() {
        return { n: 1 };
      }
    }
    const other = document.implementation.createHTMLDocument("other");
    const host = other.createElement("x-spec");
    other.body.append(host);
    const foreign = new Overlay(host, { imports: [() => Promise.resolve({ Counter })], files: [], members: [member("Counter")] });
    await foreign.whenStarted();
    foreign.resolve("spec#Counter");
    const mine = overlayOf({ Counter }, [member("Counter")]);
    await mine.overlay.whenStarted();
    mine.overlay.resolve("spec#Counter");
    const { writeSnapshots } = await import("../../../src/container.ts");
    writeSnapshots();
    const state = JSON.parse(document.getElementById(STATE_ID)!.textContent!);
    expect(Object.keys(state)).toEqual(["x-spec[0]::spec#Counter"]);
  });

  it("tells whoever asks, and lets the server render go on, when its services cannot be loaded", async () => {
    const spec: OverlaySpec = { imports: [() => Promise.reject(new Error("no chunk"))], files: [], members: [member("Thing")] };
    const parent = document.createElement("div");
    document.body.append(parent);
    const host = document.createElement("x-spec");
    parent.append(host);
    const overlay = new Overlay(host, spec);
    const child = document.createElement("div");
    host.append(child);
    const event = new InjectEvent("spec#Thing" as Token, child as HTMLElement);
    child.dispatchEvent(event);
    await expect(event.pending).rejects.toThrow("no chunk");
    await overlay.whenStarted();
  });

  it("builds and starts nothing for an injection asked while loading when the view was removed first (LC-9)", async () => {
    const built: string[] = [];
    class Late {
      constructor() {
        built.push("built");
      }
      start() {
        built.push("started");
      }
    }
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const spec: OverlaySpec = { imports: [() => gate.then(() => ({ Late }))], files: [], members: [member("Late")] };
    const parent = document.createElement("div");
    document.body.append(parent);
    const host = document.createElement("x-spec");
    parent.append(host);
    const overlay = new Overlay(host, spec);
    const child = document.createElement("div");
    host.append(child);
    const event = new InjectEvent("spec#Late" as Token, child as HTMLElement);
    child.dispatchEvent(event);
    const stopped = overlay.dispose();
    release();
    await expect(event.pending).rejects.toThrow("<x-spec> was removed before its services finished loading.");
    await stopped;
    await settle();
    expect(built).toEqual([]);
  });

  it("builds nothing for an injection answered after a service it made while installing removed the view", async () => {
    const built: string[] = [];
    let overlay!: Overlay;
    class Quitter {
      constructor() {
        built.push("quitter");
        void overlay.dispose();
      }
    }
    class Late {
      constructor() {
        built.push("late");
      }
    }
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const spec: OverlaySpec = {
      imports: [() => gate.then(() => ({ Quitter, Late }))],
      files: [],
      members: [member("Quitter", [], { eager: true }), member("Late")],
    };
    const parent = document.createElement("div");
    document.body.append(parent);
    const host = document.createElement("x-spec");
    parent.append(host);
    overlay = new Overlay(host, spec);
    const child = document.createElement("div");
    host.append(child);
    const event = new InjectEvent("spec#Late" as Token, child as HTMLElement);
    child.dispatchEvent(event);
    release();
    await expect(event.pending).rejects.toThrow("was removed before");
    await settle();
    expect(built).toEqual(["quitter"]);
  });

  it("ends what a service began in start(), a watch of its own, when it stops (RX-16, LC-7)", async () => {
    const state = reactive({ n: 0 });
    const seen: number[] = [];
    class Watcher {
      start() {
        effect(() => void seen.push(state.n));
        watch(
          () => state.n,
          (n) => seen.push(-n),
        );
      }
    }
    const { overlay } = overlayOf({ Watcher }, [member("Watcher")]);
    await overlay.whenStarted();
    overlay.resolve("spec#Watcher");
    state.n = 1;
    await flush();
    expect(seen).toEqual([0, 1, -1]);
    await overlay.dispose();
    state.n = 2;
    await flush();
    expect(seen).toEqual([0, 1, -1]);
  });
});
