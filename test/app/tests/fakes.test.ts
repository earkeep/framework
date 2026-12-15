import { describe, it, expect, vi } from "vitest";
import { container, fake, mount, story, testServices, mountStory } from "@earkeep/framework/testing";
import * as shelf from "../src/overlays/shelf.services";
import { LoudGreeter, NamesModel, ShelfRowViewModelImpl, ShelfViewModelImpl } from "../src/overlays/models";
import { ShelfView } from "../src/overlays/shelf_view";
import { AliasView } from "../src/overlays/alias_view";
import { SharedView } from "../src/overlays/shared_view";
import * as alias from "../src/overlays/alias.services";
import { ColdView } from "../src/overlays/cold_view";
import * as types from "../src/overlays/types";
import * as few from "../src/overlays/few.services";
import * as many from "../src/overlays/many.services";
import { ColdViewModelImpl } from "../src/overlays/cold.services";
import { missingHint } from "../../../src/overlay";
import { overlaySpecOf } from "../../../src/overlay";
import { plan } from "../../../src/fakes";
import { DetachedElement } from "../../../src/detached";
import { LoopAView } from "../src/overlays/loop_view";
import { ListHost } from "../src/templates/list_host";
import type { Backend, Greeter, ShelfOptions, ShelfRowViewModel } from "../src/overlays/types";

const backend = (names: string[]): Backend => ({ name: "fake", load: async () => names });
const text = (el: Element, selector: string) => el.querySelector(selector)?.textContent;

describe("mount: fake by default, real by choice", () => {
  it("builds what is listed real in the overlay of the view that provides it, over the fakes (TST-2, TST-4)", async () => {
    const mounted = await mount(ShelfView, {
      real: [shelf, ShelfRowViewModelImpl],
      fakes: [fake<Backend>(backend(["ann", "bob"]))],
    });
    expect(text(mounted.element, ".greeting")).toBe("hello shelf of 2");
    expect([...mounted.element.querySelectorAll(".row")].map((r) => r.textContent)).toEqual(["hello ann of 2", "hello bob of 2"]);
    expect(mounted.get(NamesModel).names).toEqual(["ann", "bob"]);
    expect(mounted.get(ShelfViewModelImpl).started).toBe("yes");
    mounted.dispose();
  });

  it("names the chain and the production provider of what is missing, and what nothing reaches (TST-3)", async () => {
    const error = await mount(ShelfView, { real: [shelf], fakes: [fake<ShelfOptions>({ title: "x" }), fake(LoudGreeter, {})] }).catch(
      (e: Error) => e,
    );
    expect((error as Error).message).toContain("ShelfView: ");
    expect((error as Error).message).toContain(
      "ShelfView → ShelfViewModel → NamesModel → Backend:\n    not real, not faked (production: nothing)",
    );
    expect((error as Error).message).toContain(
      "ShelfRowView → ShelfRowViewModel:\n    not real, not faked (production: ShelfRowViewModelImpl)",
    );
  });
});

describe("story, container and test services", () => {
  it("is a story the gallery mounts, with the tree read in after() (GAL-4)", async () => {
    let seen = "";
    const s = story(ShelfView, {
      real: [shelf, ShelfRowViewModelImpl],
      fakes: [fake<Backend>(backend(["ann"]))],
      after: ({ get }) => void (seen = get(NamesModel).names.join()),
    });
    const mounted = await mountStory(ShelfView, s);
    expect(seen).toBe("ann");
    expect(text(mounted.element, ".greeting")).toBe("hello shelf of 1");
    mounted.dispose();
    expect(story(ShelfView).layout).toBe("fullscreen");
  });

  it("builds in the test's own overlay what no view provides, with no DOM views (TST-2)", async () => {
    const c = container(ShelfView, { real: [shelf, ShelfRowViewModelImpl], fakes: [fake<Backend>(backend(["ann"]))] });
    c.get(NamesModel);
    await c.settle();
    expect(c.get(NamesModel).names).toEqual(["ann"]);
    expect(() => c.get("nothing#Unbuilt")).toThrow("the tree built no Unbuilt");
    expect(() => c.get(class Stray {})).toThrow("the tree built no");
    c.dispose();
  });

  // A browser always has its document; in happy-dom it can be taken away, as a node test has none.
  it.skipIf(!navigator.userAgent.includes("HappyDOM"))("builds with no document at all, over a detached stand-in", async () => {
    vi.stubGlobal("document", undefined);
    try {
      const c = container(ShelfView, { real: [shelf, ShelfRowViewModelImpl], fakes: [fake<Backend>(backend(["ann"]))] });
      c.get(NamesModel);
      await c.settle();
      expect(c.get(NamesModel).names).toEqual(["ann"]);
      c.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps a detached tree of its own: appended, contained, removed", () => {
    const a = new DetachedElement();
    const b = new DetachedElement();
    a.append(b);
    expect(a.contains(b)).toBe(true);
    expect(a.contains(null)).toBe(false);
    b.remove();
    expect(a.contains(b)).toBe(false);
    b.remove();
  });

  it("loads real and fakes from test services, where an entry of the story wins", async () => {
    const shared = testServices({ real: [shelf, ShelfRowViewModelImpl], fakes: [fake<Backend>(backend(["ann", "bob"]))] });
    const mounted = await mount(ShelfView, { services: [shared], fakes: [fake<Backend>(backend(["only"]))] });
    expect(text(mounted.element, ".greeting")).toBe("hello shelf of 1");
    mounted.dispose();
  });
});

describe("one instance under two tokens", () => {
  it("is started once and stopped once, however many tokens a constructing function hands it out under (LC-13)", async () => {
    alias.PingModel.starts = 0;
    alias.PingModel.stops = 0;
    const mounted = await mount(AliasView, { real: [alias] });
    expect(text(mounted.element, ".alias")).toBe("alias");
    expect(alias.PingModel.starts).toBe(1);
    expect(alias.PingModel.stops).toBe(0);
    mounted.dispose();
    await new Promise((resolve) => setTimeout(resolve));
    expect(alias.PingModel.stops).toBe(1);
  });
});

describe("one object handed to overlays one after another", () => {
  it("is started afresh by an overlay handed it after the one that held it was disposed (LC-13)", async () => {
    alias.PingModel.starts = 0;
    alias.PingModel.stops = 0;
    const first = await mount(SharedView, { real: [alias] });
    expect(alias.PingModel.starts).toBe(1);
    first.dispose();
    await new Promise((resolve) => setTimeout(resolve));
    expect(alias.PingModel.stops).toBe(1);
    const second = await mount(SharedView, { real: [alias] });
    expect(alias.PingModel.starts).toBe(2);
    second.dispose();
    await new Promise((resolve) => setTimeout(resolve));
    expect(alias.PingModel.stops).toBe(2);
  });
});

describe("what a story gets wrong", () => {
  it("says what no view reaches, naming a module by its first services", async () => {
    const error = await mount(ColdView, {
      real: [ColdViewModelImpl, many],
      fakes: [fake<Backend>(backend([])), fake(ShelfViewModelImpl, {})],
    }).catch((e: Error) => e);
    const message = (error as Error).message;
    expect(message).toContain("real: module [Ant, Bee, Cat, …] is not reached by ColdView");
    expect(message).toContain("fakes: Backend is not reached by ColdView");
    expect(message).toContain("fakes: ShelfViewModelImpl is not reached by ColdView");
    expect(message).not.toContain("real: ColdViewModelImpl");
  });

  it("names a module that is short, and refuses the same service in real and in fakes", async () => {
    const error = await mount(ShelfView, {
      real: [shelf, ShelfRowViewModelImpl, many],
      fakes: [fake(ShelfRowViewModelImpl, { text: "x" }), fake<Backend>(backend([]))],
    }).catch((e: Error) => e);
    const message = (error as Error).message;
    expect(message).toContain("ShelfRowViewModelImpl is in both real and fakes");
    expect(message).toContain("real: module [Ant, Bee, Cat, …] is not reached by ShelfView");
  });

  it("builds a class that takes the place of a function, with the needs it has (TST-1)", async () => {
    const mounted = await mount(ShelfView, {
      real: [shelf, ShelfRowViewModelImpl],
      fakes: [fake(shelf.greeter, LoudGreeter), fake<Backend>(backend(["ann"]))],
    });
    expect(text(mounted.element, ".greeting")).toBe("HEY shelf of 1");
    expect([...mounted.element.querySelectorAll(".row")].map((r) => r.textContent)).toEqual(["HEY ann of 1"]);
    mounted.dispose();
  });

  it("needs the plugin to name an interface, and knows only the services the plugin found", async () => {
    expect(() => (fake as (x: unknown) => unknown)({})).toThrow("needs the Earkeep Vite plugin");
    const error = await mount(ShelfView, { real: [class Stray {}] }).catch((e: Error) => e);
    expect((error as Error).message).toContain("Stray is not a service the Earkeep Vite plugin knows");
    const anon = await mount(ShelfView, { real: [() => 1] }).catch((e: Error) => e);
    expect((anon as Error).message).toContain("A function is not a service");
    const none = await mount(ShelfView, { real: [types] }).catch((e: Error) => e);
    expect((none as Error).message).toContain("A module is not a service");
  });

  it("says where a service lives when something off the path asks for it", () => {
    const token = overlaySpecOf(ShelfView)!.members.find((m) => m.label === "ShelfRowViewModelImpl")!.token;
    expect(missingHint(token)).toBe(" ShelfRowViewModelImpl lives in the overlay of <x-shelf>, which is not on the path.");
    expect(missingHint("nowhere#Nothing")).toBe("");
  });
});

describe("what a test may leave out", () => {
  it("lists nothing real or faked by default, and builds only the services listed real", async () => {
    expect(testServices({})).toEqual({ real: [], fakes: [] });
    expect(testServices({ real: [ColdViewModelImpl] }).fakes).toEqual([]);
    expect(testServices({ fakes: [fake<Backend>(backend([]))] }).real).toEqual([]);
    const cold = await mount(ColdView, { real: [ColdViewModelImpl] });
    expect(text(cold.element, ".cold")).toBe("cold");
    cold.dispose();
    const shelfOnly = await mount(ShelfView, {
      real: [ShelfViewModelImpl, NamesModel, ShelfRowViewModelImpl],
      fakes: [
        fake(shelf.greeter, { greet: (n: string) => `fake ${n}` }),
        fake(shelf.shelfOptions, { title: "t" }),
        fake<Backend>(backend(["ann"])),
      ],
    });
    expect(text(shelfOnly.element, ".greeting")).toBe("fake shelf");
    shelfOnly.dispose();
  });

  it("asks nothing of a view that has no declaration, and names a module of three or fewer", async () => {
    expect(plan(ListHost as never, {}).real.size).toBe(0);
    const error = await mount(ColdView, { real: [ColdViewModelImpl, few] }).catch((e: Error) => e);
    expect((error as Error).message).toContain("real: module [Egg, Fig] is not reached by ColdView");
  });

  it("refuses a class that is no view, and says problem when there is one", async () => {
    const stray = await mount(class Stray extends HTMLElement {} as never, {}).catch((e: Error) => e);
    expect((stray as Error).message).toBe("Stray was not processed by the Earkeep Vite plugin");
    const one = await mount(ShelfView, { real: [shelf, ShelfRowViewModelImpl] }).catch((e: Error) => e);
    expect((one as Error).message).toContain("ShelfView: 1 problem\n");
  });

  it("walks views that render each other once, and lets an own real win over a fake of test services", async () => {
    const reached = plan(LoopAView, { fakes: [fake<ShelfRowViewModel>({ text: "row" })] });
    expect([...reached.values.keys()]).toHaveLength(1);
    const shared = testServices({
      real: [ShelfRowViewModelImpl],
      fakes: [fake(shelf.greeter, { greet: (n: string) => `shared ${n}` }), fake<Backend>(backend(["ann"]))],
    });
    const mounted = await mount(ShelfView, { services: [shared], real: [shelf] });
    expect(text(mounted.element, ".greeting")).toBe("hello shelf of 1");
    mounted.dispose();
  });
});
