import { describe, it, expect, afterEach } from "vitest";
import { assignedNodes, given } from "@earkeep/framework";
import { SlotCard, type SlotCardProps } from "../src/slots/slot_card";
import { SlotParent, type SlotParentProps } from "../src/slots/slot_parent";
import { SlotRelay } from "../src/slots/slot_relay";
import { SlotSwitch, type SlotSwitchProps } from "../src/slots/slot_switch";
import { mount, settle } from "./helpers";

// Referenced so the modules load and define their elements.
void [SlotCard, SlotParent, SlotRelay, SlotSwitch];

const card = (markup: string) =>
  mount("x-slot-card", (el) => {
    el.innerHTML = markup;
  });

describe("slots in light DOM", () => {
  afterEach(() => document.body.replaceChildren());

  it("puts each child in its slot: by name, else the default one (SL-1)", async () => {
    const el = card(`<b slot="title">Hello</b><p class="given">World</p>`);
    await settle();
    expect(el.querySelector(".title > b")?.textContent).toBe("Hello");
    expect(el.querySelector(".body > p.given")?.textContent).toBe("World");
    // No slot element is left between a container and its content.
    expect(el.querySelector("slot")).toBeNull();
    // What a slot is given replaces its fallback.
    expect(el.querySelector(".empty")).toBeNull();
    expect(el.querySelector(".title")?.textContent).toBe("Hello");
  });

  it("shows a slot's fallback while it is given nothing, and the content once it is (SL-2)", async () => {
    const el = card("");
    await settle();
    expect(el.querySelector(".body .empty")?.textContent).toBe("Nothing here");
    expect(el.querySelector(".title")?.textContent).toBe("Untitled");
    const later = document.createElement("p");
    later.className = "later";
    el.append(later);
    await settle();
    expect(el.querySelector(".body > p.later")).toBe(later);
    expect(el.querySelector(".empty")).toBeNull();
  });

  it("holds out a child no slot takes, as a shadow root does (SL-2)", async () => {
    const el = card(`<i slot="nowhere">gone</i><p>kept</p>`);
    await settle();
    expect(el.querySelector("i")).toBeNull();
    expect(el.querySelector(".body > p")?.textContent).toBe("kept");
  });

  it("keeps a parent template's parts updating among the slotted content (SL-4)", async () => {
    const parent = mount<SlotParent & SlotParentProps & HTMLElement>("x-slot-parent", (el) => {
      el.title = "First";
      el.body = "One";
    });
    await settle();
    const title = parent.querySelector(".title > .t");
    expect(title?.textContent).toBe("First");
    expect(parent.querySelector(".body > .b")?.textContent).toBe("One");
    parent.title = "Second";
    parent.body = "Two";
    await settle();
    expect(parent.querySelector(".title > .t")).toBe(title);
    expect(title?.textContent).toBe("Second");
    expect(parent.querySelector(".body > .b")?.textContent).toBe("Two");
  });

  it("puts the same nodes back when a slot is drawn again (SL-4)", async () => {
    const el = card(`<p class="given">Body</p>`) as SlotCard & SlotCardProps & HTMLElement;
    await settle();
    const given = el.querySelector(".given");
    el.open = false;
    await settle();
    expect(el.querySelector(".given")).toBeNull();
    el.open = true;
    await settle();
    expect(el.querySelector(".body > .given")).toBe(given);
  });

  it("says what a slot holds, and tells when it changes (SL-5)", async () => {
    const el = card(`<b slot="title">T</b>`) as SlotCard & SlotCardProps & HTMLElement;
    await settle();
    const slot = el.body.value!;
    expect(slot.isConnected).toBe(false);
    expect(assignedNodes(slot)).toEqual([]);
    const changes: string[] = [];
    slot.addEventListener("slotchange", () => changes.push("default"));
    const p = document.createElement("p");
    el.append(p);
    await settle();
    expect(assignedNodes(slot)).toEqual([p]);
    expect(changes).toEqual(["default"]);
  });

  it("keeps what a parent's part straight in a slot shows next to it when the slot is filled again", async () => {
    const sw = mount<SlotSwitch & SlotSwitchProps & HTMLElement>("x-slot-switch");
    await settle();
    expect(sw.querySelector(".body > p.a")).not.toBeNull();
    sw.which = "b";
    await settle();
    expect(sw.querySelector(".body > p.b")).not.toBeNull();
    expect(sw.querySelector("p.a")).toBeNull();
    // The card draws its body again: the part's markers and what is now
    // between them go back together.
    sw.open = false;
    await settle();
    sw.open = true;
    await settle();
    expect(sw.querySelector(".body > p.b")).not.toBeNull();
    expect(sw.querySelector(".empty")).toBeNull();
    sw.which = "a";
    await settle();
    expect([...sw.querySelectorAll(".body > p")].map((p) => p.className)).toEqual(["a"]);
  });

  it("keeps the focus on a given control it moves into its slot", async () => {
    const el = document.createElement("x-slot-card");
    const input = document.createElement("input");
    el.append(input);
    document.body.append(el);
    input.focus();
    await settle();
    expect(el.querySelector(".body > input")).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it("keeps the focus where it was when it fills a slot again (SL-4)", async () => {
    const el = card("");
    const input = document.createElement("input");
    el.append(input);
    await settle();
    input.focus();
    // Something more is given: the slot is filled again, the input moved with the rest.
    el.append(document.createElement("p"));
    await settle();
    expect(el.querySelector(".body > input + p")).not.toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it("says what an element was given for a slot, before it renders and after", async () => {
    const el = document.createElement("x-slot-card");
    el.innerHTML = `<b slot="title">T</b>\n  <p>one</p><!--note-->`;
    expect(given(el, "title").map((n) => n.textContent)).toEqual(["T"]);
    expect(given(el).map((n) => n.textContent)).toEqual(["one"]);
    document.body.append(el);
    await settle();
    expect(given(el, "title").map((n) => n.textContent)).toEqual(["T"]);
    expect(given(el).map((n) => n.textContent)).toEqual(["one"]);
    expect(given(el, "nowhere")).toEqual([]);
  });

  it("passes an element's own slot on into another's (re-projection) (SL-6)", async () => {
    const relay = mount("x-slot-relay", (el) => {
      el.innerHTML = `<p class="given">Passed on</p>`;
    });
    await settle();
    // What the relay was given, through its own slot, in the card's body.
    expect(relay.querySelector("x-slot-card .body > p.given")?.textContent).toBe("Passed on");
    expect(relay.querySelector("x-slot-card .title > b")?.textContent).toBe("Relayed");
  });
});
