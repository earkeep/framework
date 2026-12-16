import { describe, it, expect, beforeAll, vi } from "vitest";
import { InjectEvent } from "@earkeep/framework/container";
import { metaOf } from "@earkeep/framework/element";
import { reactive } from "@earkeep/framework/reactivity";
import { configureResume } from "../../../src/resume/client.ts";
import { defineTables, fnv1a } from "../../../src/resume/wire.ts";
import { AsyncHydrate, type Label } from "../src/asyncinject/views";
import { mount, settle } from "./helpers";

const tables = defineTables({ v: 7, tags: ["x-async-hydrate"] });
beforeAll(() => configureResume({ tables }));

/**
 * The server's drawing of a view that waits stays as it is until the model is there (VW-12): the host's record names
 * its parts, and the markers the drawing is kept by are made from it. Built here with the DOM API, not parsed from a
 * string, so it is the same in happy-dom and in Chrome and every environment runs the keep-the-drawing path of a
 * hydrating view (async_inject.browser.test.ts checks the same page, parsed, in Chrome only).
 */
describe("hydrating a view that waits, from a resumed host built with the DOM API", () => {
  it("keeps the server's nodes while it waits and makes them live once it resolves (VW-12)", async () => {
    const host = document.createElement("div");
    let resolve!: (v: Label) => void;
    const promise = new Promise<Label>((res) => (resolve = res));
    const token = metaOf(AsyncHydrate)!.token!;
    host.addEventListener(InjectEvent.type, (e) => {
      const event = e as InjectEvent<Label>;
      if (event.token !== token) return;
      event.answer(promise);
      event.stopPropagation();
    });
    document.body.append(host);

    const p = document.createElement("p");
    p.className = "late";
    p.textContent = "from the server";
    const button = document.createElement("button");
    button.append("count 0");
    // The writer's script: the paragraph's text, the button's click, and the number in the button's text.
    const record = document.createElement("script");
    record.type = "application/earkeep+json";
    record.textContent = JSON.stringify({
      v: 7,
      c: 0,
      s: fnv1a("p,button"),
      p: [
        { k: 0, a: [0], g: 0, f: 0 },
        { k: 3, a: [1], n: 0 },
        { k: 0, a: [1], g: 0, f: 6, l: 1 },
      ],
    });
    const el = mount("x-async-hydrate", (view) => view.append(p, button, record), host);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await settle();
    expect(el.querySelector(".hydrate-loading")).toBeNull();
    expect(el.querySelector("p")).toBe(p);
    expect(el.querySelector("button")).toBe(button);
    expect(p.isConnected).toBe(true);

    resolve(
      reactive({
        label: "from the server",
        count: 0,
        inc() {
          this.count++;
        },
      }) as Label,
    );
    await settle();
    expect(el.querySelector("p")).toBe(p);
    expect(el.querySelector("button")).toBe(button);
    expect(el.querySelector(".hydrate-loading")).toBeNull();
    button.click();
    await settle();
    expect(button.textContent).toBe("count 1");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
