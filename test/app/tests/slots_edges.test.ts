/**
 * Slots in the less common places: a slot passed on (re-projection) and what it is said to hold, content
 * appended to an element after its slots are filled, a slot no element drew, and a page without
 * MutationObserver.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { assignedNodes, given } from "@earkeep/framework";
import { SlotCard } from "../src/slots/slot_card";
import { SlotRelay } from "../src/slots/slot_relay";
import { SlotMaybe } from "../src/slots/slot_maybe";
import { SlotTwice } from "../src/slots/slot_twice";
import { TagChip } from "../src/ui/tag_chip";
import { mount, settle } from "./helpers";

void [SlotCard, SlotRelay, SlotMaybe, SlotTwice, TagChip];

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("slots passed on", () => {
  it("says a relay's slot is what the card was given for its default slot, not for a named one", async () => {
    const relay = mount("x-slot-relay", (el) => (el.innerHTML = "<i>passed</i>"));
    await settle();
    const card = relay.querySelector("x-slot-card")!;
    expect(given(card).map((n) => n.nodeName)).toEqual(["SLOT"]);
    expect(given(card, "title").map((n) => n.textContent)).toEqual(["Relayed"]);
    expect(card.querySelector(".body i")?.textContent).toBe("passed");
  });

  it("gives content appended to the relay later on to the card, through the relay's slot", async () => {
    const relay = mount("x-slot-relay", (el) => (el.innerHTML = "<i>first</i>"));
    await settle();
    const later = document.createElement("i");
    later.textContent = "later";
    relay.append(later);
    await settle();
    expect([...relay.querySelectorAll(".body i")].map((n) => n.textContent)).toEqual(["first", "later"]);
  });

  it("keeps a relayed slot together when the card fills its slots again", async () => {
    const relay = mount("x-slot-relay", (el) => (el.innerHTML = "<i>kept</i>"));
    await settle();
    const card = relay.querySelector("x-slot-card") as HTMLElement & { open: boolean };
    card.open = false;
    await settle();
    expect(card.querySelector(".body")).toBeNull();
    card.open = true;
    await settle();
    expect(card.querySelector(".body i")?.textContent).toBe("kept");
  });
});

describe("content appended later", () => {
  it("ignores a node appended into the element's own drawing, and one it has already", async () => {
    const card = mount("x-slot-card", (el) => (el.innerHTML = "<p>given</p>"));
    await settle();
    // Into the card's own drawing: not given content.
    card.querySelector(".card")!.append(document.createElement("hr"));
    // A given node appended again where it is: nothing new.
    const p = card.querySelector(".body p")!;
    card.querySelector(".body")!.append(p);
    await settle();
    expect(given(card).map((n) => n.textContent)).toEqual(["given"]);
    expect(card.querySelector(".card > hr")).not.toBeNull();
  });

  it("keeps the focus on a control moved into a slot by a later fill", async () => {
    const card = mount("x-slot-card");
    await settle();
    const input = document.createElement("input");
    card.append(input);
    input.focus();
    await settle();
    expect(card.querySelector(".body input")).toBe(input);
    expect(document.activeElement).toBe(input);
  });
});

describe("without the usual surroundings", () => {
  it("fills slots once without MutationObserver, and leaves later children as they are", async () => {
    vi.stubGlobal("MutationObserver", undefined);
    const card = mount("x-slot-card", (el) => (el.innerHTML = "<p>given</p>"));
    await settle();
    expect(card.querySelector(".body p")?.textContent).toBe("given");
    card.append(document.createElement("hr"));
    await settle();
    expect(card.querySelector(".body hr")).toBeNull();
  });

  it("leaves a slot no element drew where it is", async () => {
    const div = document.createElement("div");
    div.innerHTML = `<slot><p>plain</p></slot>`;
    document.body.append(div);
    const card = mount("x-slot-card", (el) => el.append(div));
    await settle();
    expect(card.querySelector(".body div slot p")?.textContent).toBe("plain");
  });

  it("leaves a slot no element drew where it is, also when it is passed on through a relay", async () => {
    const relay = mount("x-slot-relay", (el) => (el.innerHTML = `<div class="raw"><slot><p>plain</p></slot></div>`));
    await settle();
    expect(relay.querySelector("x-slot-card .body div.raw slot p")?.textContent).toBe("plain");
    // Drawn again, the card finds the raw slot among what the relay passed on, and leaves it alone.
    const card = relay.querySelector("x-slot-card") as HTMLElement & { open: boolean };
    card.open = false;
    await settle();
    card.open = true;
    await settle();
    // And drawn once more with the relayed content in place.
    (card as unknown as { hotUpdate(): void }).hotUpdate();
    await settle();
    expect(card.querySelector(".body div.raw slot p")?.textContent).toBe("plain");
  });

  it("leaves its children alone when, back in the page, its template draws no slot", async () => {
    const el = mount<HTMLElement & { show: boolean }>("x-slot-maybe", (e) => {
      e.innerHTML = "<p>given</p>";
      e.show = true;
    });
    await settle();
    expect(el.querySelector(".box p")?.textContent).toBe("given");
    el.remove();
    await settle();
    el.show = false;
    document.body.append(el);
    await settle();
    expect(el.querySelector(".box slot, .box p")).toBeNull();
  });

  it("holds out what no drawn slot takes, and takes it back when it is appended again", async () => {
    const el = mount<HTMLElement & { show: boolean }>("x-slot-maybe", (e) => {
      e.innerHTML = "<p>given</p>";
      e.show = true;
    });
    await settle();
    const p = el.querySelector("p")!;
    el.show = false;
    await settle();
    expect(p.isConnected).toBe(false);
    // Appended again, it is the same given node: still held out.
    el.append(p);
    await settle();
    expect(given(el)).toEqual([p]);
    el.show = true;
    await settle();
    expect(el.querySelector(".box p")).toBe(p);
  });

  it("gives a slot back what it held when a template that dropped it draws it again", async () => {
    const el = mount<HTMLElement & { show: boolean }>("x-slot-maybe", (e) => {
      e.innerHTML = "<p>given</p>";
      e.show = true;
    });
    await settle();
    const p = el.querySelector("p")!;
    el.show = false;
    await settle();
    expect(given(el)).toEqual([p]);
    el.show = true;
    await settle();
    expect(el.querySelector(".box > p")).toBe(p);
  });

  it("gives the content to the first of two slots of a name in the page, also one drawn later before the other", async () => {
    const el = mount<HTMLElement & { early: boolean }>("x-slot-twice", (e) => (e.innerHTML = "<i>given</i>"));
    await settle();
    expect(el.querySelector(".late i")?.textContent).toBe("given");
    el.early = true;
    await settle();
    expect(el.querySelector(".early i")?.textContent).toBe("given");
    expect(el.querySelector(".late i")).toBeNull();
  });
});

describe("what slots and elements are said to hold", () => {
  it("says a slot no element placed holds nothing, and counts text an element was given", async () => {
    expect(assignedNodes(document.createElement("slot"))).toEqual([]);
    const card = mount("x-slot-card", (el) => (el.innerHTML = "just text"));
    expect(given(card).map((n) => n.textContent)).toEqual(["just text"]);
    expect(given(card, "title")).toEqual([]);
  });
});

describe("given elements inserted with their element", () => {
  it("draws the given elements its slots take, and none it holds out", async () => {
    const card = document.createElement("x-slot-card");
    card.innerHTML = `<x-tag-chip label="kept"></x-tag-chip><x-tag-chip slot="nope" label="out"></x-tag-chip>`;
    document.body.append(card);
    await settle();
    expect([...card.querySelectorAll("x-tag-chip")].map((c) => c.textContent?.trim())).toEqual(["kept"]);
  });
});
