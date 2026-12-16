/**
 * Hydrating light-DOM elements with slotted content (SL-11): a host the server gave children is sent as it was given them
 * (a script flagged `u`, SSR-26), and the browser takes those children as given, with their identity, and draws the element
 * around them. What a slot shows as its fallback was never given, so it is drawn by the element again.
 */
import { describe, it, expect, vi, beforeAll, afterEach, type MockInstance } from "vitest";
import { UIElement, assignedNodes, given, html } from "@earkeep/framework";
import { configureResume, recordOf, resumeContainer } from "../../../src/resume/client.ts";
import { defineTables, fnv1a } from "../../../src/resume/wire.ts";
import { SlotAside } from "../src/slots/slot_aside";
import { SlotCard } from "../src/slots/slot_card";
import { SlotInner } from "../src/slots/slot_inner";
import { ShadowBox } from "../src/slots/shadow_box";
import { SlotThrough } from "../src/slots/slot_through";
import { SlotParent, type SlotParentProps } from "../src/slots/slot_parent";
import { SlotRelay } from "../src/slots/slot_relay";
import { script } from "./resume_pages.ts";
import { settle } from "./helpers";

// Referenced so the modules load and define their elements.
void [ShadowBox, SlotAside, SlotCard, SlotInner, SlotParent, SlotRelay, SlotThrough];

type Parent = SlotParent & SlotParentProps & HTMLElement;

const tables = defineTables({
  v: 7,
  tags: [
    "x-slot-card",
    "x-slot-parent",
    "x-slot-relay",
    "x-slot-aside",
    "x-slot-late",
    "x-slot-late-relay",
    "x-slot-late-aside",
    "x-slot-nest",
    "x-slot-late-nest",
    "x-slot-inner",
    "x-shadow-box",
    "x-slot-through",
  ],
});
beforeAll(() => configureResume({ tables }));

/** What the writer sends after the children a host was given: they are signed as they are and flagged `u`. */
const gave = (c: number, tags: string) => script({ v: 7, c, s: fnv1a(tags), u: 1, p: [] });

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

const page = `<x-slot-card><b slot="title">Hello</b><p class="given">World</p>${gave(0, "b,p")}</x-slot-card>`;

/** A parent that drew a card from its template: the card holds the parent's nodes, and the parent's record has their parts. */
const parentPage = (tag: string, c: number, title: string, body: string) =>
  `<${tag}><x-slot-card><span class="t" slot="title">${title}</span><p class="b">${body}</p>${gave(0, "span,p")}</x-slot-card>${script({
    v: 7,
    c,
    s: fnv1a("x-slot-card"),
    p: [
      { k: 0, a: [0, 0], g: 0, f: 0 },
      { k: 0, a: [0, 1], g: 0, f: 0 },
    ],
  })}</${tag}>`;

describe("hydrating an element with slotted content (SL-11)", () => {
  it("takes the children it was given as given, keeping the nodes, and draws around them", async () => {
    const holder = served(page);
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
    expect(card.querySelector("script")).toBeNull();
  });

  it("draws a slot's fallback as its own, never as given", async () => {
    const holder = served(`<x-slot-card><b slot="title">Hello</b>${gave(0, "b")}</x-slot-card>`);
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
    const holder = served(parentPage("x-slot-parent", 1, "First", "One"));
    const title = holder.querySelector(".t")!;
    const body = holder.querySelector(".b")!;
    await hydrate(holder, (h) => {
      // The client's state, set as the server's was before the elements upgrade.
      const parent = h.querySelector("x-slot-parent") as Parent;
      // The bootstrap has taken every script out of the page as it parsed; here the card's is read before its caller draws.
      recordOf(parent.querySelector("x-slot-card")!);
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
    const holder = served(`<x-slot-relay><p class="given">Passed on</p>${gave(2, "p")}</x-slot-relay>`);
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
    const holder = served(`<x-slot-aside><i>note</i>${gave(3, "i")}</x-slot-aside>`);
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

/** A card as the writer writes it: its slots between comment markers, and a record of its one part. */
const cardDrawn = (s: number, title: string, body: string) =>
  `<x-slot-card><section class="card"><h2 class="title">${title}</h2><div class="body">${body}</div></section>${script({
    v: 7,
    c: 0,
    s,
    p: [{ k: 5, a: [0], r: 1, m: 1 }],
  })}</x-slot-card>`;

describe("hydrating a host whose drawing holds its slots, as the writer wrote it (SL-11)", () => {
  it("puts a card back as it was given, keeping the nodes and not giving its fallbacks", async () => {
    const holder = served(
      cardDrawn(3363976159, '<!--slot--><b slot="title">Hello</b><!--/slot-->', '<!--slot--><p class="given">World</p><!--/slot-->'),
    );
    const title = holder.querySelector("b")!;
    const body = holder.querySelector("p")!;
    await hydrate(holder);
    const card = holder.querySelector<SlotCard & HTMLElement>("x-slot-card")!;
    expect(card.querySelector(".title > b")).toBe(title);
    expect(card.querySelector(".body > p.given")).toBe(body);
    expect(card.querySelector(".empty")).toBeNull();
    expect(card.querySelectorAll("section")).toHaveLength(1);
    expect(given(card, "title")).toEqual([title]);
  });

  it("leaves the fallbacks of a host it drew to that host", async () => {
    const holder = served(
      `<x-slot-aside><aside><!--slot--><i>note</i><!--/slot--></aside>${cardDrawn(
        2734295973,
        "<!--slot fallback-->Untitled<!--/slot-->",
        '<!--slot fallback--><p class="empty">Nothing here</p><!--/slot-->',
      )}${script({ v: 7, c: 3, s: 2094023956, p: [] })}</x-slot-aside>`,
    );
    const note = holder.querySelector("i")!;
    await hydrate(holder);
    const aside = holder.querySelector("x-slot-aside")!;
    expect(aside.querySelector("aside > i")).toBe(note);
    expect(given(aside)).toEqual([note]);
    expect(aside.querySelector("x-slot-card .title")?.textContent).toBe("Untitled");
    expect(aside.querySelector("x-slot-card .body .empty")?.textContent).toBe("Nothing here");
  });

  it("passes a slot of its own on inside the host it drew, with what it was given", async () => {
    const holder = served(
      `<x-slot-relay>${cardDrawn(
        3363976159,
        '<!--slot--><b slot="title">Relayed</b><!--/slot-->',
        '<!--slot--><!--slot--><p class="given">Passed on</p><!--/slot--><!--/slot-->',
      )}${script({ v: 7, c: 2, s: 1008973967, p: [] })}</x-slot-relay>`,
    );
    const passed = holder.querySelector("p.given")!;
    await hydrate(holder);
    const relay = holder.querySelector("x-slot-relay")!;
    expect(relay.querySelector("x-slot-card .body > p.given")).toBe(passed);
    expect(relay.querySelector("x-slot-card .title > b")?.textContent).toBe("Relayed");
    expect(relay.querySelectorAll("x-slot-card")).toHaveLength(1);
    expect(relay.querySelector(".empty")).toBeNull();
  });
});

// Defining an element after the page drew it: happy-dom upgrades such an element unlike a browser, losing what it was
// given whether or not the server drew it, so these run in Chrome only.
describe.skipIf("happyDOM" in window)("an element defined after the page drew it (SL-11)", () => {
  it("leaves a host that drew before its caller was defined, and draws the caller afresh", async () => {
    const holder = served(parentPage("x-slot-late", 4, "First", "One"));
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

  it("puts back a host defined after the card it drew, passing its slot on with what it was given", async () => {
    const holder = served(
      `<x-slot-late-relay>${cardDrawn(
        3363976159,
        '<!--slot--><b slot="title">Relayed</b><!--/slot-->',
        '<!--slot--><!--slot--><p class="given">Passed on</p><!--/slot--><!--/slot-->',
      )}${script({ v: 7, c: 5, s: fnv1a("x-slot-card"), p: [] })}</x-slot-late-relay>`,
    );
    const passed = holder.querySelector("p.given")!;
    await hydrate(holder);
    customElements.define("x-slot-late-relay", class extends SlotRelay {});
    await settle();
    const late = holder.querySelector("x-slot-late-relay")!;
    expect(late.querySelector("x-slot-card .body > p.given")).toBe(passed);
    expect(late.querySelectorAll("x-slot-card")).toHaveLength(1);
    expect(late.querySelector(".empty")).toBeNull();
  });

  it("puts back a host defined after the card it drew, leaving that card's fallbacks to the card", async () => {
    const holder = served(
      `<x-slot-late-aside><aside><!--slot--><i>note</i><!--/slot--></aside>${cardDrawn(
        2734295973,
        "<!--slot fallback-->Untitled<!--/slot-->",
        '<!--slot fallback--><p class="empty">Nothing here</p><!--/slot-->',
      )}${script({ v: 7, c: 6, s: 2094023956, p: [] })}</x-slot-late-aside>`,
    );
    const note = holder.querySelector("i")!;
    await hydrate(holder);
    customElements.define("x-slot-late-aside", class extends SlotAside {});
    await settle();
    const late = holder.querySelector("x-slot-late-aside")!;
    expect(late.querySelector("aside > i")).toBe(note);
    expect(given(late)).toEqual([note]);
    expect(late.querySelectorAll("x-slot-card")).toHaveLength(1);
    expect(late.querySelector("x-slot-card .body .empty")?.textContent).toBe("Nothing here");
  });

  it("puts back a host whose drawn host has not drawn yet, leaving that host's fallbacks to it", async () => {
    const holder = served(
      `<x-slot-late-nest><aside><!--slot--><i>note</i><!--/slot--></aside><x-slot-nest><section class="card"><h2 class="title"><!--slot fallback-->Untitled<!--/slot--></h2><div class="body"><!--slot fallback--><p class="empty">Nothing here</p><!--/slot--></div></section>${script(
        { v: 7, c: 7, s: fnv1a("section,h2,div,p"), p: [] },
      )}</x-slot-nest>${script({ v: 7, c: 8, s: fnv1a("aside,i,x-slot-nest"), p: [] })}</x-slot-late-nest>`,
    );
    const note = holder.querySelector("i")!;
    const nest = holder.querySelector("x-slot-nest")!;
    // Its markup is marked up as resuming does, but the element has not drawn: it is not defined.
    resumeContainer(nest);
    await hydrate(holder);
    customElements.define("x-slot-late-nest", class extends SlotAside {});
    await settle();
    const late = holder.querySelector("x-slot-late-nest")!;
    expect(late.querySelector("aside > i")).toBe(note);
    expect(given(late)).toEqual([note]);
  });

  it("in a page no server drew, given a part by its caller, is not taken for a server's drawing", async () => {
    customElements.define(
      "x-slot-giver",
      class extends UIElement {
        render() {
          return html`<x-slot-late-relayr>${"a"}${html`<slot></slot>`}</x-slot-late-relayr>`;
        }
      },
    );
    const giver = document.createElement("x-slot-giver");
    giver.innerHTML = "<i>given</i>";
    document.body.append(giver);
    await settle();
    customElements.define("x-slot-late-relayr", class extends SlotCard {});
    await settle();
    const body = giver.querySelector("x-slot-late-relayr .body")!;
    expect(body.textContent).toContain("a");
    expect(body.querySelector("i")?.textContent).toBe("given");
    expect(body.querySelector(".empty")).toBeNull();
  });
});

/** The real writer's output (SL-11) for `SlotInner` over a page that gave it `<i>page</i>`, or nothing, with the card it draws:
 * the card's script is there before the inner host's, which is not marked yet when the inner host upgrades first. */
const cardInInner = (given: string, s: number) =>
  `<x-slot-inner><div><!--slot${given ? "" : " fallback"}-->${given}<!--/slot--></div><x-slot-card><section class="card"><h2 class="title"><!--slot fallback-->Untitled<!--/slot--></h2><div class="body"><!--slot--><p class="s">static</p><!--/slot--></div></section>${script(
    { v: 7, c: 0, s: 2734295973, p: [] },
  )}</x-slot-card>${script({ v: 7, c: 9, s, p: [] })}</x-slot-inner>`;

describe("a host that draws another host holding slots of its own (SL-11)", () => {
  it("takes only its own slots' content as given, leaving the nested card's drawing alone", async () => {
    const holder = await hydrate(served(cardInInner("<i>page</i>", 3201899547)));
    const host = holder.querySelector("x-slot-inner")!;
    const page = host.querySelector("i")!;
    expect(given(host)).toEqual([page]);
    expect(host.querySelector("div")!.contains(page)).toBe(true);
    expect(holder.querySelectorAll("p.s")).toHaveLength(1);
    expect(host.querySelector("x-slot-card .body")!.textContent).toBe("static");
    expect(warn).not.toHaveBeenCalled();
  });

  it("takes nothing as given when it was given nothing, and draws the card once", async () => {
    const holder = await hydrate(served(cardInInner("", 3970454036)));
    const host = holder.querySelector("x-slot-inner")!;
    expect(given(host)).toEqual([]);
    expect(holder.querySelectorAll("p.s")).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("a host that passes its slot into a shadow-DOM host (SL-11)", () => {
  it("still puts back what it was given: the shadow host's light children are not a drawing of its own", async () => {
    const holder = await hydrate(
      served(
        `<x-slot-through><x-shadow-box><template shadowrootmode="open"><span><slot></slot></span></template><!--slot--><i>page</i><!--/slot-->${script({ v: 7, c: 10, s: 3089710020, p: [] })}</x-shadow-box>${script({ v: 7, c: 11, s: 2923881862, p: [] })}</x-slot-through>`,
      ),
    );
    const host = holder.querySelector("x-slot-through")!;
    expect(given(host)).toEqual([holder.querySelector("i")]);
    expect(host.querySelectorAll("i")).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });
});
