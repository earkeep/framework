import { describe, it, expect, vi } from "vitest";
import { override } from "@earkeep/framework";
import { value } from "@earkeep/framework/di";
import { NamesModel, ShelfTicker } from "../src/overlays/models";
import type { Backend } from "../src/overlays/types";
import { captureErrors, mount, settle } from "./helpers";

const backend = (names: string[]): Backend => ({ name: "fake", load: async () => names });

/** A host the app's entry would be: it supplies the boundary. */
function entry(names: string[] = ["ann", "bob"]) {
  const host = document.createElement("div");
  document.body.append(host);
  override(host, [value<Backend>(backend(names))]);
  return host;
}

const q = (el: Element, selector: string) => el.querySelector(selector);

describe("the overlay of a view that provides a services file", () => {
  it("loads the services as the view connects, and draws the loading content until then", async () => {
    NamesModel.log.length = 0;
    const shelf = mount("x-shelf", undefined, entry());
    expect(q(shelf, ".shelf-loading")?.textContent).toBe("loading the shelf");
    // The first load is a fetch of its own in a browser.
    await vi.waitFor(() => expect(q(shelf, ".shelf-loading")).toBeNull());
    await settle();
    expect(q(shelf, ".greeting")?.textContent).toBe("hello shelf of 2");
    expect(q(shelf, "h2")).not.toBeNull();
  });

  it("gives each child view the instance its nearest providing view holds, built for its props", async () => {
    const shelf = mount("x-shelf", undefined, entry(["ann", "bob", "cy"]));
    await settle();
    const rows = [...shelf.querySelectorAll(".row")].map((r) => r.textContent);
    expect(rows).toEqual(["hello ann of 3", "hello bob of 3", "hello cy of 3"]);
  });

  it("starts what a service depends on first, and Started waits for it", async () => {
    NamesModel.log.length = 0;
    const shelf = mount("x-shelf", undefined, entry());
    await settle();
    expect(NamesModel.log).toEqual(["names start", "shelf start"]);
    expect(q(shelf, ".started")?.textContent).toBe("yes");
  });

  it("makes a static eager service when the overlay is ready, though nothing asks for it", async () => {
    const before = ShelfTicker.ticks;
    mount("x-shelf", undefined, entry());
    await settle();
    expect(ShelfTicker.ticks).toBe(before + 1);
  });

  it("is ready at once the second time, with no loading content", async () => {
    mount("x-shelf", undefined, entry());
    await settle();
    const again = mount("x-shelf", undefined, entry());
    expect(q(again, ".shelf-loading")).toBeNull();
    expect(q(again, ".greeting")?.textContent).toBe("hello shelf of 0");
    await settle();
    expect(q(again, ".greeting")?.textContent).toBe("hello shelf of 2");
  });

  it("stops its services, dependents first, when the view disconnects", async () => {
    const host = entry();
    mount("x-shelf", undefined, host);
    await settle();
    NamesModel.log.length = 0;
    host.remove();
    await settle();
    expect(NamesModel.log).toEqual(["shelf stop", "names stop"]);
  });

  it("keeps everything when the view moves within the page", async () => {
    const host = entry();
    const shelf = mount("x-shelf", undefined, host);
    await settle();
    NamesModel.log.length = 0;
    const other = document.createElement("div");
    host.append(other);
    other.append(shelf);
    await settle();
    expect(NamesModel.log).toEqual([]);
    expect(q(shelf, ".greeting")).not.toBeNull();
  });

  it("builds nothing when the view goes away before its services have loaded", async () => {
    NamesModel.log.length = 0;
    const host = document.createElement("div");
    document.body.append(host);
    mount("x-cold", undefined, host);
    host.remove();
    await new Promise((r) => setTimeout(r, 200));
    expect(NamesModel.log).toEqual([]);
    const again = mount("x-cold");
    await vi.waitFor(() => expect(q(again, ".cold")?.textContent).toBe("cold"));
    expect(NamesModel.log).toEqual(["cold start"]);
  });

  it("says what is missing, and where it would be, when nothing on the path provides a need", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const errors = captureErrors(() => {
      mount("x-shelf", undefined, host);
    });
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    const message = (errors[0] as Error).cause instanceof Error ? ((errors[0] as Error).cause as Error).message : "";
    expect(message).toBe("<x-shelf> → ShelfViewModelImpl → NamesModel → Backend: nothing on the path provides it.");
    expect(q(host, ".greeting")).toBeNull();
  });
});
