import { describe, it, expect } from "vitest";
import { InjectEvent } from "@earkeep/framework/container";
import { metaOf } from "@earkeep/framework/element";
import { reactive } from "@earkeep/framework/reactivity";
import { AsyncHydrate, type Label } from "../src/asyncinject/views";
import { mount, settle } from "./helpers";

/**
 * The server's markup of a view that waits stays as it is until the model is there (VW-12). Built here with the DOM
 * API, not parsed from a string, so it is the same in happy-dom and in Chrome and every environment runs the
 * keep-the-markup path of a hydrating view (async_inject.browser.test.ts checks the same page, parsed, in Chrome only).
 */
describe("hydrating a view that waits, from server markup built with the DOM API", () => {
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
    button.append("count ", document.createComment("["), "0", document.createComment("]"));
    const el = mount("x-async-hydrate", (view) => view.append(document.createComment("["), p, button, document.createComment("]")), host);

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
  });
});
