/**
 * A server render and the hydration of light-DOM elements with slotted content (SL-11): the server shows what each slot
 * was given between its markers, and the browser takes that content back as given, with its identity, and draws the
 * element again around it.
 */
import { describe, it, expect, vi, afterEach, type MockInstance } from "vitest";
import { UIElement, assignedNodes, given, html } from "@earkeep/framework";
import { SlotAside } from "../src/slots/slot_aside";
import { SlotCard } from "../src/slots/slot_card";
import { SlotParent, type SlotParentProps } from "../src/slots/slot_parent";
import { SlotRelay } from "../src/slots/slot_relay";
import { mount, settle } from "./helpers";

// Referenced so the modules load and define their elements.
void [SlotAside, SlotCard, SlotParent, SlotRelay];

type Parent = SlotParent & SlotParentProps & HTMLElement;

/** Draw what `build` puts in a host as the server would, and return the markup. */
async function serverRender(build: (host: HTMLElement) => void) {
  document.documentElement.setAttribute("data-earkeep-render", "server");
  const host = mount("div");
  build(host);
  await settle();
  const markup = host.innerHTML;
  host.remove();
  document.documentElement.removeAttribute("data-earkeep-render");
  await settle();
  return markup;
}

/** The server's markup, parsed but not yet in the page: its elements upgrade when it connects. */
function served(markup: string) {
  const holder = document.createElement("div");
  holder.innerHTML = markup;
  return holder;
}

let warn: MockInstance;
afterEach(() => warn?.mockRestore());

/** Connect a served page, as the browser does once the element modules have loaded. */
async function hydrate(holder: HTMLElement, setup?: (holder: HTMLElement) => void) {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  setup?.(holder);
  document.body.append(holder);
  await settle();
  return holder;
}

const page = `<x-slot-card><b slot="title">Hello</b><p class="given">World</p></x-slot-card>`;

describe("a server render of an element with slotted content (SL-11)", () => {
  it("shows the given content in its slots, between markers, and says which slots show their fallback", async () => {
    const given = await serverRender((host) => (host.innerHTML = page));
    expect(given).toContain(`<h2 class="title"><!--slot--><b slot="title">Hello</b><!--/slot--></h2>`);
    expect(given).toContain(`<div class="body"><!--slot--><p class="given">World</p><!--/slot--></div>`);
    const empty = await serverRender((host) => (host.innerHTML = "<x-slot-card></x-slot-card>"));
    expect(empty).toContain(`<!--slot fallback-->Untitled<!--/slot-->`);
    expect(empty).toContain(`<!--slot fallback--><p class="empty">Nothing here</p><!--/slot-->`);
  });
});

describe("hydrating an element with slotted content (SL-11)", () => {
  it("takes what its slots show back as given, keeping the nodes, and draws around them", async () => {
    const holder = served(await serverRender((host) => (host.innerHTML = page)));
    const title = holder.querySelector("b")!;
    const body = holder.querySelector("p.given")!;
    await hydrate(holder);
    const card = holder.querySelector<SlotCard & HTMLElement>("x-slot-card")!;
    expect(warn).not.toHaveBeenCalled();
    expect(card.querySelector(".title > b")).toBe(title);
    expect(card.querySelector(".body > p.given")).toBe(body);
    expect(card.querySelector(".empty")).toBeNull();
    expect(card.querySelectorAll("section")).toHaveLength(1);
    expect(assignedNodes(card.body.value!)).toEqual([body]);
    expect(given(card, "title")).toEqual([title]);
  });

  it("takes a fallback the server showed as its own, not as given", async () => {
    const holder = served(await serverRender((host) => (host.innerHTML = `<x-slot-card><b slot="title">Hello</b></x-slot-card>`)));
    await hydrate(holder);
    const card = holder.querySelector<SlotCard & HTMLElement>("x-slot-card")!;
    expect(warn).not.toHaveBeenCalled();
    expect(card.querySelector(".body .empty")?.textContent).toBe("Nothing here");
    expect(assignedNodes(card.body.value!)).toEqual([]);
    expect(given(card)).toEqual([]);
    // Given content later still goes into the slot, replacing the fallback.
    const later = document.createElement("p");
    later.className = "later";
    card.append(later);
    await settle();
    expect(card.querySelector(".body > p.later")).toBe(later);
    expect(card.querySelector(".empty")).toBeNull();
  });

  it("keeps the nodes a parent's template gave, and its parts among them go on updating", async () => {
    const holder = served(
      await serverRender((host) =>
        mount<Parent>(
          "x-slot-parent",
          (el) => {
            el.title = "First";
            el.body = "One";
          },
          host,
        ),
      ),
    );
    const title = holder.querySelector(".t")!;
    const body = holder.querySelector(".b")!;
    await hydrate(holder, (h) => {
      // The client's state, set as the server's was before the elements upgrade.
      const parent = h.querySelector("x-slot-parent") as Parent;
      parent.title = "First";
      parent.body = "One";
    });
    expect(warn).not.toHaveBeenCalled();
    const parent = holder.querySelector<Parent>("x-slot-parent")!;
    expect(parent.querySelector("x-slot-card .title > .t")).toBe(title);
    expect(parent.querySelector("x-slot-card .body > .b")).toBe(body);
    expect(title.textContent).toBe("First");
    parent.title = "Second";
    parent.body = "Two";
    await settle();
    expect(parent.querySelector("x-slot-card .title > .t")).toBe(title);
    expect(title.textContent).toBe("Second");
    expect(body.textContent).toBe("Two");
  });

  it("passes a slot of its own on (re-projection) with what it was given", async () => {
    const holder = served(await serverRender((host) => (host.innerHTML = `<x-slot-relay><p class="given">Passed on</p></x-slot-relay>`)));
    const passed = holder.querySelector("p.given")!;
    await hydrate(holder);
    const relay = holder.querySelector("x-slot-relay")!;
    expect(warn).not.toHaveBeenCalled();
    expect(relay.querySelector("x-slot-card .body > p.given")).toBe(passed);
    expect(relay.querySelector("x-slot-card .title > b")?.textContent).toBe("Relayed");
    expect(relay.querySelectorAll("x-slot-card")).toHaveLength(1);
    expect(relay.querySelector(".empty")).toBeNull();
  });

  it("leaves the fallbacks of a host it drew to that host", async () => {
    const holder = served(await serverRender((host) => (host.innerHTML = `<x-slot-aside><i>note</i></x-slot-aside>`)));
    const note = holder.querySelector("i")!;
    await hydrate(holder);
    const aside = holder.querySelector("x-slot-aside")!;
    expect(warn).not.toHaveBeenCalled();
    expect(aside.querySelector("aside > i")).toBe(note);
    expect(given(aside)).toEqual([note]);
    expect(aside.querySelector("x-slot-card .title")?.textContent).toBe("Untitled");
    expect(aside.querySelector("x-slot-card .body .empty")?.textContent).toBe("Nothing here");
  });
});

// Defining an element after the page drew it: happy-dom upgrades such an element unlike a browser, losing what it was
// given whether or not the server drew it, so these run in Chrome only.
describe.skipIf("happyDOM" in window)("an element defined after the page drew it (SL-11)", () => {
  it("leaves a host that drew before its caller was defined, and draws the caller afresh", async () => {
    const markup = await serverRender((host) =>
      mount<Parent>(
        "x-slot-parent",
        (el) => {
          el.title = "First";
          el.body = "One";
        },
        host,
      ),
    );
    const holder = served(markup.replaceAll("x-slot-parent", "x-slot-late"));
    await hydrate(holder);
    // The card, defined first, has drawn around what it was given.
    expect(holder.querySelector("x-slot-card .title > .t")?.textContent).toBe("First");
    const late = holder.querySelector("x-slot-late") as Parent;
    customElements.define("x-slot-late", class extends SlotParent {});
    late.title = "First";
    late.body = "One";
    await settle();
    expect(late.querySelectorAll("x-slot-card section")).toHaveLength(1);
    expect(late.querySelector("x-slot-card .title > .t")?.textContent).toBe("First");
    expect(late.querySelector("x-slot-card .body > .b")?.textContent).toBe("One");
  });

  it("in a page no server drew, given a part by its caller, is not taken for a server's drawing", async () => {
    customElements.define(
      "x-slot-giver",
      class extends UIElement {
        render() {
          return html`<x-slot-later>${"a"}${html`<slot></slot>`}</x-slot-later>`;
        }
      },
    );
    const giver = mount("x-slot-giver", (el) => (el.innerHTML = "<i>given</i>"));
    await settle();
    customElements.define("x-slot-later", class extends SlotCard {});
    await settle();
    const body = giver.querySelector("x-slot-later .body")!;
    expect(body.textContent).toContain("a");
    expect(body.querySelector("i")?.textContent).toBe("given");
    expect(body.querySelector(".empty")).toBeNull();
  });
});
