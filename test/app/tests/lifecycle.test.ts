import { describe, it, expect, beforeEach } from "vitest";
import { createContainer } from "@earkeep/framework/testing";
import { LifecycleApp } from "../src/lifecycle/LifecycleApp";
import { FailingApp } from "../src/lifecycle/FailingApp";
import { AbortApp } from "../src/lifecycle/AbortApp";
import { EffectsApp } from "../src/lifecycle/EffectsApp";
import { AlphaModel, PlainModel, SlowModel } from "../src/lifecycle/models";
import { Counter } from "../src/reactivity/Counter";
import { log, open, fail, reset } from "../src/lifecycle/log";
import { mount, settle } from "./helpers";

beforeEach(() => reset());

describe("start", () => {
  it("does nothing until the container starts: constructors have no side effects", async () => {
    const container = createContainer(LifecycleApp);
    container.resolve(AlphaModel);
    await settle();
    expect(log).toEqual([]);
  });

  it("starts a model after the start() of the models it depends on, and independent ones together", async () => {
    const container = createContainer(LifecycleApp);
    let started = false;
    const done = container.start().then(() => (started = true));
    await settle();
    expect(log).toEqual(["alpha:start"]);

    open("alpha");
    await settle();
    // beta and gamma both depend on alpha only: they start together, after it, and see its state
    expect(log).toEqual(["alpha:start", "alpha:ready", "beta:start alpha.ready=true", "gamma:start alpha.ready=true"]);

    open("gamma");
    await settle();
    expect(log).not.toContain("delta:start"); // delta needs beta too
    open("beta");
    await done;
    expect(started).toBe(true);
    expect(log.slice(-1)).toEqual(["delta:start"]);
  });

  it("returns the same promise when started twice", async () => {
    const container = createContainer(LifecycleApp);
    open("alpha");
    open("beta");
    open("gamma");
    const a = container.start();
    const b = container.start();
    await Promise.all([a, b]);
    expect(log.filter((l) => l === "alpha:start")).toHaveLength(1);
  });

  it("rejects with the chain that failed and does not start the models waiting for it", async () => {
    const container = createContainer(FailingApp);
    const result = container.start();
    await settle();
    fail("flaky", new Error("network down"));
    await expect(result).rejects.toThrow(/FlakyModel[\s\S]*network down/);
    expect(log).toEqual(["flaky:start"]);
  });
});

describe("stop", () => {
  async function startedLifecycle() {
    const container = createContainer(LifecycleApp);
    open("alpha");
    open("beta");
    open("gamma");
    await container.start();
    log.length = 0;
    return container;
  }

  it("stops dependents before their dependencies, and waits for async stops", async () => {
    const container = await startedLifecycle();
    await container.stop();
    expect(log[0]).toBe("delta:stop");
    expect(log).toContain("beta:stop alpha.ready=true");
    expect(log.indexOf("alpha:stop")).toBeGreaterThan(log.indexOf("beta:stopped"));
    expect(log.indexOf("alpha:stop")).toBeGreaterThan(log.indexOf("gamma:stop"));
    expect(log.at(-1)).toBe("alpha:stop");
  });

  it("does not stop models that were never started", async () => {
    const container = await startedLifecycle();
    container.resolve(PlainModel);
    await container.stop();
    expect(log).not.toContain("plain:stop");

    const failing = createContainer(FailingApp);
    const result = failing.start();
    await settle();
    fail("flaky", new Error("nope"));
    await result.catch(() => {});
    log.length = 0;
    await failing.stop();
    expect(log).not.toContain("downstream:stop");
  });

  it("aborts the signal of a start() that is still running", async () => {
    const container = createContainer(AbortApp);
    void container.start().catch(() => {});
    await settle();
    expect(log).toEqual(["slow:start"]);
    await container.stop();
    expect(log).toContain("slow:aborted");
    expect(container.resolve(SlowModel)?.aborted ?? true).toBe(true);
    open("slow");
    await settle();
    expect(log).toContain("slow:done aborted=true");
  });

  it("disposes watch and effect calls made during start()", async () => {
    const container = createContainer(EffectsApp);
    await container.start();
    const counter = container.resolve(Counter)!;
    counter.count = 1;
    expect(log).toEqual(["effect:0", "effect:1", "watch:0->1"]);
    await container.stop();
    counter.count = 2;
    expect(log).toEqual(["effect:0", "effect:1", "watch:0->1"]);
  });
});

describe("containers in the DOM", () => {
  it("starts when its element connects and stops when it is removed", async () => {
    open("alpha");
    open("beta");
    open("gamma");
    const app = mount("x-lifecycle-app");
    await settle();
    expect(log).toContain("delta:start");
    app.remove();
    await settle();
    expect(log).toContain("delta:stop");
    expect(log.at(-1)).toBe("alpha:stop");
  });

  it("does not restart when the element is moved within the page", async () => {
    open("alpha");
    open("beta");
    open("gamma");
    const a = mount("div");
    const b = mount("div");
    const app = mount("x-lifecycle-app", undefined, a);
    await settle();
    b.append(app);
    await settle();
    expect(log.filter((l) => l === "alpha:start")).toHaveLength(1);
    expect(log.filter((l) => l.endsWith(":stop"))).toEqual([]);
  });

  it("gets a new container when the element connects again after it was stopped", async () => {
    open("alpha");
    open("beta");
    open("gamma");
    const app = mount("x-lifecycle-app");
    await settle();
    app.remove();
    await settle();
    document.body.append(app);
    await settle();
    expect(log.filter((l) => l === "alpha:start")).toHaveLength(2);
  });

  it("renders before the starts have finished", async () => {
    const app = mount("x-lifecycle-app");
    expect(app.textContent).toContain("Lifecycle");
    await settle();
    expect(log).toEqual(["alpha:start"]);
    open("alpha");
    open("beta");
    open("gamma");
    await settle();
  });
});
