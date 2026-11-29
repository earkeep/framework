import { describe, it, expect, afterEach } from "vitest";
import { assignedNodes } from "@earkeep/framework";
import { SlotCard } from "../src/slots/SlotCard";
import { SlotParent } from "../src/slots/SlotParent";
import { SlotRelay } from "../src/slots/SlotRelay";
import { mount, settle } from "./helpers";

// Referenced so the modules load and define their elements.
void [SlotCard, SlotParent, SlotRelay];

const card = (markup: string) =>
  mount("x-slot-card", (el) => {
    el.innerHTML = markup;
  });

describe("slots in light DOM", () => {
  afterEach(() => document.body.replaceChildren());

  it("puts each child in its slot: by name, else the default one", async () => {
    const el = card(`<b slot="title">Hello</b><p class="given">World</p>`);
    await settle();
    expect(el.querySelector(".title slot[name=title] > b")?.textContent).toBe("Hello");
    expect(el.querySelector(".body slot:not([name]) > p.given")?.textContent).toBe("World");
    // What a slot is given replaces its fallback.
    expect(el.querySelector(".empty")).toBeNull();
    expect(el.querySelector(".title")?.textContent).toBe("Hello");
  });

  it("shows a slot's fallback while it is given nothing, and the content once it is", async () => {
    const el = card("");
    await settle();
    expect(el.querySelector(".body .empty")?.textContent).toBe("Nothing here");
    expect(el.querySelector(".title")?.textContent).toBe("Untitled");
    const later = document.createElement("p");
    later.className = "later";
    el.append(later);
    await settle();
    expect(el.querySelector(".body slot > p.later")).toBe(later);
    expect(el.querySelector(".empty")).toBeNull();
  });

  it("holds out a child no slot takes, as a shadow root does", async () => {
    const el = card(`<i slot="nowhere">gone</i><p>kept</p>`);
    await settle();
    expect(el.querySelector("i")).toBeNull();
    expect(el.querySelector(".body p")?.textContent).toBe("kept");
  });

  it("keeps a parent template's parts updating among the slotted content", async () => {
    const parent = mount<SlotParent & HTMLElement>("x-slot-parent", (el) => {
      el.title = "First";
      el.body = "One";
    });
    await settle();
    const title = parent.querySelector(".title slot > .t");
    expect(title?.textContent).toBe("First");
    expect(parent.querySelector(".body slot > .b")?.textContent).toBe("One");
    parent.title = "Second";
    parent.body = "Two";
    await settle();
    expect(parent.querySelector(".title slot > .t")).toBe(title);
    expect(title?.textContent).toBe("Second");
    expect(parent.querySelector(".body slot > .b")?.textContent).toBe("Two");
  });

  it("puts the same nodes back when a slot is drawn again", async () => {
    const el = card(`<p class="given">Body</p>`) as SlotCard & HTMLElement;
    await settle();
    const given = el.querySelector(".given");
    el.open = false;
    await settle();
    expect(el.querySelector(".given")).toBeNull();
    el.open = true;
    await settle();
    expect(el.querySelector(".body slot > .given")).toBe(given);
  });

  it("says what a slot holds, and tells when it changes", async () => {
    const el = card(`<b slot="title">T</b>`);
    await settle();
    const slot = el.querySelector<HTMLSlotElement>("slot:not([name])")!;
    expect(assignedNodes(slot)).toEqual([]);
    const changes: string[] = [];
    el.addEventListener("slotchange", (e) => changes.push((e.target as HTMLSlotElement).name || "default"));
    const p = document.createElement("p");
    el.append(p);
    await settle();
    expect(assignedNodes(slot)).toEqual([p]);
    expect(changes).toEqual(["default"]);
    expect(assignedNodes(el.querySelector<HTMLSlotElement>("slot[name=title]")!).map((n) => n.textContent)).toEqual(["T"]);
  });

  it("passes an element's own slot on into another's (re-projection)", async () => {
    const relay = mount("x-slot-relay", (el) => {
      el.innerHTML = `<p class="given">Passed on</p>`;
    });
    await settle();
    // The relay's slot holds what it was given, and sits in the card's body.
    expect(relay.querySelector("x-slot-card .body slot > slot > p.given")?.textContent).toBe("Passed on");
    expect(relay.querySelector("x-slot-card .title slot > b")?.textContent).toBe("Relayed");
  });
});
