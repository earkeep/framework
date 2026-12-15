import { describe, it, expect, afterEach } from "vitest";
import { GlobalKeys, type GlobalKeysProps } from "../src/events/global_keys";
import { mount, settle } from "./helpers";

void GlobalKeys;

describe("document and window events bound in a template", () => {
  afterEach(() => document.body.replaceChildren());

  it("hears the document's and the window's events while the part is drawn (TPL-25)", async () => {
    const el = mount<GlobalKeys & GlobalKeysProps & HTMLElement>("x-global-keys");
    await settle();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    window.dispatchEvent(new Event("resize"));
    expect(el.keys).toEqual(["a"]);
    expect(el.resizes).toBe(1);
  });

  it("stops hearing them when the part is no longer drawn (TPL-9)", async () => {
    const el = mount<GlobalKeys & GlobalKeysProps & HTMLElement>("x-global-keys");
    await settle();
    el.listening = false;
    await settle();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }));
    window.dispatchEvent(new Event("resize"));
    expect(el.keys).toEqual([]);
    expect(el.resizes).toBe(0);
  });

  it("stops hearing them when the element leaves the page, and not while it is moved (TPL-9)", async () => {
    const el = mount<GlobalKeys & GlobalKeysProps & HTMLElement>("x-global-keys");
    await settle();
    // Moved within the page: still listening.
    const other = document.createElement("div");
    document.body.append(other);
    other.append(el);
    await settle();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }));
    expect(el.keys).toEqual(["c"]);
    el.remove();
    await settle();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "d" }));
    expect(el.keys).toEqual(["c"]);
  });
});
