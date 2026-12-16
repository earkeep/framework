/**
 * Listeners of the document and the window on a page that wakes on interaction (SSR-26, BLD-18): the host sleeps, the bootstrap
 * catches the event that reaches the document or the window, and the wake calls that host's handlers directly with the original
 * event, once, in the order of a client render; the event is never dispatched again for them.
 */
import { describe, it, expect, afterEach } from "vitest";
import {
  both,
  capclick,
  capdoc,
  nestedLight,
  nestedShadow,
  ordA,
  ordB,
  preventclick,
  redispatching,
  trap,
  stopdoc,
  imm,
  two,
  wrap,
  wrapOverAwake,
  wrapShadow,
  plainWrapOverStopLeaf,
  onceWrap,
  slowKey,
  preventSelf,
  nester,
  qHost,
  dropdown,
  dropdownKeyup,
  EVENTS_OF_BUILD,
  fails,
  hello,
  menu,
  inertGlobal,
  inBrowser,
  parsing,
  pin,
  resizer,
  scrollDoc,
  scrollWin,
  second,
  shortcut,
  stopper_,
  stopper,
} from "./resume_pages.ts";

afterEach(() => document.querySelectorAll("iframe").forEach((frame) => frame.remove()));

const entry = new URL("./resume_entry.ts", import.meta.url).href;

type Page = Awaited<ReturnType<typeof parsing>>["win"] & { __log?: string[]; __loaded?: string[]; __seen?: Event[] };
const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, what: string) {
  for (let i = 0; i < 200 && !condition(); i++) await wait(25);
  expect(condition(), what).toBe(true);
}

const click = () => new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });

describe.skipIf(!inBrowser)("a host with a listener of the document or the window sleeps until the event (SSR-26)", () => {
  it("a click-outside host stays asleep through other events, then runs its handler once with the original event", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(hello() + dropdown());
    await page.close();
    const win = page.win as Page;
    const host = page.doc.querySelector("ek-dropdown")!;
    expect(win.__loaded).toBeUndefined();
    // Not the host's event, and nothing is wired: a keydown and a click's neighbour reach nothing.
    page.doc.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, composed: true }));
    await wait(100);
    expect(win.__loaded).toBeUndefined();
    expect(page.registry.has(host)).toBe(true);
    let original: Event | undefined;
    page.doc.addEventListener("click", (e) => (original ??= e), true);
    page.doc.body.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 1, "the handler ran");
    await wait(100);
    // Once; for the page's own document; the event the document dispatched, whose target and path read as they did then; no other host woke.
    expect(win.__log).toEqual(["outside click true body phase=3 inside=false"]);
    expect(win.__seen).toHaveLength(1);
    expect(win.__seen![0]).toBe(original);
    expect(win.__loaded).toEqual(["ek-dropdown"]);
    expect(page.registry.has(host)).toBe(false);
    expect(page.registry.has(page.doc.querySelector("ek-hello")!)).toBe(true);
    // The handler's reads are the dispatch's no more once it has run: the event is as an event that is over.
    expect(original!.currentTarget).toBeNull();
    expect(original!.composedPath()).toEqual([]);
    // Awake now: the next click is the listener's own, once.
    page.doc.body.dispatchEvent(click());
    await wait(100);
    expect(win.__log).toEqual(["outside click true body phase=3 inside=false", "outside click true body phase=3 inside=false"]);
  });

  it("a click inside the host is a click for its handler as well: the path the bootstrap saw is what the handler reads", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(dropdown());
    await page.close();
    const win = page.win as Page;
    page.doc.querySelector("button")!.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 1, "the handler ran");
    await wait(100);
    expect(win.__log).toEqual(["outside click true button phase=3 inside=true"]);
  });

  it("a click on a sleeping host that has an element's @click and every kind of global listener runs each once, in client order", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(both());
    await page.close();
    const win = page.win as Page;
    page.doc.querySelector("button")!.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 5, "the handlers ran");
    await wait(100);
    expect(win.__log).toEqual(["window capture", "document capture", "button", "document", "window"]);
  });

  it("a keydown shortcut with @window:keydown.prevent has its default prevented at once, and its handler runs when the module has loaded", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(shortcut());
    await page.close();
    const win = page.win as Page;
    const key = new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true, composed: true });
    // dispatchEvent answers false for an event whose default was prevented by the time it returns: before any code loaded.
    expect(page.doc.body.dispatchEvent(key)).toBe(false);
    expect(win.__loaded).toBeUndefined();
    await until(() => (win.__log?.length ?? 0) >= 1, "the handler ran");
    expect(win.__log).toEqual(["key k true"]);
    // Awake: the handler prevents it itself, as the template says.
    expect(page.doc.body.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true, composed: true }))).toBe(
      false,
    );
    await wait(50);
    expect(win.__log).toEqual(["key k true", "key j true"]);
  });

  it("two hosts with listeners of the document are both woken, and each event reaches both in the order the events came", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(dropdownKeyup() + second());
    await page.close();
    const win = page.win as Page;
    page.doc.body.dispatchEvent(click());
    page.doc.body.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, composed: true }));
    await until(() => (win.__log?.length ?? 0) >= 3, "the handlers ran");
    await wait(100);
    // The first host has no keyup listener in its template, only in the record's list: it is called for what it has attached.
    expect(win.__log).toEqual(["outside click true body phase=3 inside=false", "second click", "second keyup"]);
    expect(win.__loaded!.sort()).toEqual(["ek-dropdown", "ek-second"]);
  });

  it("a resize before the wake is called with the window as its target and currentTarget, and a burst is one call, the last", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(resizer());
    await page.close();
    const win = page.win as Page;
    const resize = (n: number) => Object.assign(new Event("resize"), { n });
    win.dispatchEvent(resize(1));
    await until(() => (win.__log?.length ?? 0) >= 1, "the handler ran");
    expect(win.__log).toEqual(["resize 1 true true"]);
    // Asleep again: a second page for the burst.
    const burst = await parsing({ entry, events: EVENTS_OF_BUILD });
    await burst.write(resizer());
    await burst.close();
    const w = burst.win as Page;
    for (let n = 1; n <= 5; n++) w.dispatchEvent(resize(n));
    await until(() => (w.__log?.length ?? 0) >= 1, "the handler ran");
    await wait(100);
    expect(w.__log).toEqual(["resize 5 true true"]);
  });

  it("another listener of the document is not run a second time by the wake, and neither is a global listener of a host that was already awake", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(dropdown() + pin());
    await page.close();
    const win = page.win as Page;
    let plain = 0;
    page.doc.addEventListener("click", () => plain++);
    // The menu's host wakes for a click elsewhere; the document's own listener saw that click once, and nothing was dispatched again.
    page.doc.body.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 1, "the handler ran");
    await wait(100);
    expect(plain).toBe(1);
    expect(win.__log).toEqual(["outside click true body phase=3 inside=false"]);
    // A click on the pin's button wakes it, and the replay for its handlers is a dispatch again: the awake menu has had the visitor's click
    // and does not take the replay for another (a listener written by hand would: that is the page's own).
    page.doc.querySelector("ek-pin button")!.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 4, "the pin's handlers ran");
    await wait(100);
    expect(win.__log).toEqual([
      "outside click true body phase=3 inside=false",
      "outside click true button phase=3 inside=false",
      "pin",
      "save",
    ]);
  });

  it("a handler that throws is reported and the others still run; an event at the document itself is at its target", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(dropdown() + fails() + second());
    await page.close();
    const win = page.win as Page;
    page.doc.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 2, "the other hosts' handlers ran");
    await wait(100);
    // The document is the target: the phase is the target's, and it has no tag name.
    expect(win.__log).toEqual(["outside click true undefined phase=2 inside=false", "second click"]);
    expect(page.errors).toEqual(["boom"]);
  });

  it("a host that has left the page before its turn is not woken, and the page is not held up", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(dropdown() + second());
    await page.close();
    const win = page.win as Page;
    page.doc.body.dispatchEvent(click());
    page.doc.querySelector("ek-dropdown")!.remove();
    await until(() => (win.__log?.length ?? 0) >= 1, "the other host's handler ran");
    await wait(100);
    expect(win.__log).toEqual(["second click"]);
    expect(win.__loaded).toEqual(["ek-second"]);
  });

  it("a stopPropagation in a global listener ends the event for what comes after it: the window's, and from a capture listener the elements' too", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(stopper_());
    await page.close();
    const win = page.win as Page;
    page.doc.body.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, composed: true }));
    await until(() => (win.__log?.length ?? 0) >= 1, "the handler ran");
    await wait(100);
    expect(win.__log).toEqual(["document stop"]);
    // Awake: a click stopped in the document's capture reaches no element and no window listener, natively, and the same by the wake.
    page.doc.querySelector("button")!.dispatchEvent(click());
    await wait(100);
    expect(win.__log).toEqual(["document stop", "capture stop"]);
    const again = await parsing({ entry, events: EVENTS_OF_BUILD });
    await again.write(stopper_());
    await again.close();
    again.doc.querySelector("button")!.dispatchEvent(click());
    await wait(200);
    expect((again.win as Page).__log).toEqual(["capture stop"]);
  });

  it("events that reach different listeners are not one burst: a scroll of the document is the document's and the window's, one of the window alone the window's", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(scrollDoc() + scrollWin());
    await page.close();
    const win = page.win as Page;
    page.doc.dispatchEvent(new Event("scroll", { bubbles: true }));
    win.dispatchEvent(new Event("scroll"));
    await until(() => (win.__log?.length ?? 0) >= 3, "the handlers ran");
    await wait(100);
    expect(win.__log).toEqual(["doc scroll", "win scroll", "win scroll"]);
  });

  it("a host that never renders is given up on, and the others are still called", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(inertGlobal() + second());
    await page.close();
    const win = page.win as Page;
    page.doc.body.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 1, "the other host's handler ran");
    expect(win.__log).toEqual(["second click"]);
  });

  it("a stopPropagation in an element's handler during the replay keeps the document's listener of the same host from running, as in a client render", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(menu());
    await page.close();
    const win = page.win as Page;
    page.doc.querySelector("div")!.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 1, "the handler ran");
    await wait(150);
    expect(win.__log).toEqual(["inside"]);
  });

  it("an event an awake element stopped does not wake a host with a listener of the document, and one that was not stopped does", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(stopper() + dropdown());
    await page.close();
    const win = page.win as Page;
    // The first click wakes the stopper (its .stop is applied at once); the second reaches an awake element that stops it in the template's own walk.
    page.doc.querySelector("button")!.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 1, "the stopper ran");
    page.doc.querySelector("button")!.dispatchEvent(click());
    await wait(200);
    expect(win.__log).toEqual(["stop", "stop"]);
    expect(win.__loaded).toEqual(["ek-stop-out"]);
    page.doc.body.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 3, "the menu's handler ran");
    expect(win.__log!.at(-1)).toBe("outside click true body phase=3 inside=false");
  });

  it("a non-bubbling event reaches the capture listeners of the document and the window, and the bubble ones only when it is dispatched at them", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(`<div id="t"></div>` + scrollDoc() + scrollWin() + capdoc());
    await page.close();
    const win = page.win as Page;
    // A scroll of a <div> does not bubble: the document's capture listener hears it, no bubble listener does (and those hosts are not woken).
    page.doc.getElementById("t")!.dispatchEvent(new Event("scroll"));
    await until(() => (win.__log?.length ?? 0) >= 1, "the capture listener ran");
    await wait(150);
    expect(win.__log).toEqual(["cap scroll"]);
    expect(win.__loaded).toEqual(["ek-capdoc"]);
    // Dispatched at the document, it is at its target: the document's bubble listener hears it, the window's does not.
    page.doc.dispatchEvent(new Event("scroll"));
    await until(() => win.__log!.includes("doc scroll"), "the document's listener ran");
    await wait(150);
    expect(win.__log!.filter((one) => one !== "cap scroll")).toEqual(["doc scroll"]);
    expect(win.__loaded).not.toContain("ek-scroll-win");
  });

  it("an event an awake listener stopped in the bubble phase still ran the capture listeners, and applies no .prevent of a bubble listener it never reached", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(`<button id="b">x</button>` + capclick() + preventclick());
    await page.close();
    const win = page.win as Page;
    page.doc.body.addEventListener("click", (e) => e.stopPropagation());
    // The capture listener's own .prevent is applied at once; the bubble listener is not reached, so it is neither woken nor applied.
    expect(page.doc.getElementById("b")!.dispatchEvent(click())).toBe(false);
    await until(() => (win.__log?.length ?? 0) >= 1, "the capture listener ran");
    await wait(150);
    expect(win.__log).toEqual(["cap click"]);
    expect(win.__loaded).toEqual(["ek-capclick"]);
    const only = await parsing({ entry, events: EVENTS_OF_BUILD });
    await only.write(`<button id="b">x</button>` + preventclick());
    await only.close();
    only.doc.body.addEventListener("click", (e) => e.stopPropagation());
    expect(only.doc.getElementById("b")!.dispatchEvent(click())).toBe(true);
    await wait(200);
    expect((only.win as Page).__loaded).toBeUndefined();
  });

  it("a .stop of a sleeping element keeps the bubble listeners of the document from running and from preventing, but not the capture ones, which run first", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(stopper() + capclick() + preventclick());
    await page.close();
    const win = page.win as Page;
    expect(page.doc.querySelector("button")!.dispatchEvent(click())).toBe(false);
    await until(() => (win.__log?.length ?? 0) >= 2, "the handlers ran");
    await wait(150);
    expect(win.__log).toEqual(["cap click", "stop"]);
    expect(win.__loaded).not.toContain("ek-preventclick");
    const bubble = await parsing({ entry, events: EVENTS_OF_BUILD });
    await bubble.write(stopper() + preventclick());
    await bubble.close();
    expect(bubble.doc.querySelector("button")!.dispatchEvent(click())).toBe(true);
    await wait(200);
    expect((bubble.win as Page).__log).toEqual(["stop"]);
  });

  it("a later event does not overtake an earlier one for the same handler, when the host before it in the queue is slow", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(ordA() + ordB());
    await page.close();
    const win = page.win as Page & { __delay?: Record<string, number> };
    win.__delay = { "ek-ord-a": 300 };
    const numbered = (n: number) => Object.assign(click(), { n });
    page.doc.body.dispatchEvent(numbered(1));
    await wait(150);
    page.doc.body.dispatchEvent(numbered(2));
    await until(() => (win.__log?.length ?? 0) >= 4, "every handler ran");
    expect(win.__log!.filter((one) => one.startsWith("a"))).toEqual(["a1", "a2"]);
    expect(win.__log!.filter((one) => one.startsWith("b"))).toEqual(["b1", "b2"]);
  });

  it("hosts inside hosts are called outer first, as a client render attaches them, in the light DOM and in a shadow root", async () => {
    for (const markup of [nestedLight(), nestedShadow()]) {
      const page = await parsing({ entry, events: EVENTS_OF_BUILD });
      await page.write(markup);
      await page.close();
      const win = page.win as Page;
      page.doc.body.dispatchEvent(click());
      await until(() => (win.__log?.length ?? 0) >= 2, "both ran");
      await wait(100);
      expect(win.__log).toEqual(["outer", "inner"]);
    }
  });

  it("an awake ancestor's listener, which heard the click itself, is not run again by the replay for a host that slept", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(wrap());
    await page.close();
    const win = page.win as Page;
    // The first click is on the ancestor's own div: it wakes it, and its .stop is held at once.
    let reached = 0;
    page.win.addEventListener("click", () => reached++);
    page.doc.querySelector("div")!.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 1, "the ancestor's handler ran");
    // Now the ancestor is awake and stops the click on its way up; the leaf host slept through it.
    page.doc.querySelector("button")!.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 3, "the leaf's handler ran");
    await wait(150);
    expect(win.__log).toEqual(["wrap", "wrap", "leaf"]);
    // The ancestor's .stop is the replay's too: nothing above the document heard either click, the original or the dispatch again.
    expect(reached).toBe(0);
  });

  it("a handler that dispatches the very event it was given leaves its nested listeners the event as it really is", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(`<div id="t"></div>` + redispatching());
    await page.close();
    const win = page.win as Page & { __nested?: string[] };
    win.__nested = [];
    page.doc.body.addEventListener("click", (e) => {
      const target = e.target as Element;
      win.__nested!.push(
        `${target.id} ${e.currentTarget === page.doc.body} ${e.eventPhase} ${e.composedPath().includes(page.doc.getElementById("t")!)}`,
      );
      // A stop in the nested dispatch is a real one: it keeps the event from the window in that dispatch.
      if (target.id === "t") e.stopPropagation();
    });
    page.win.addEventListener("click", () => win.__nested!.push("window"));
    page.doc.body.dispatchEvent(click());
    await until(() => win.__nested!.length >= 3, "the nested dispatch ran");
    await wait(100);
    // The first is the visitor's own click, at the body; the second is the handler's, at the div, as it really went.
    expect(win.__nested).toEqual([" true 2 false", "window", "t true 3 true"]);
  });

  it("a stopImmediatePropagation in a global listener ends the event for the other hosts' listeners too (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(trap() + second());
    await page.close();
    const win = page.win as Page;
    page.doc.body.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, composed: true }));
    await until(() => (win.__log?.length ?? 0) >= 1, "the trap ran");
    await wait(150);
    expect(win.__log).toEqual(["trap"]);
  });

  it("a stop in a listener ends the targets after its own, not the other hosts' listeners on the same target; an immediate stop ends them (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(stopdoc() + second());
    await page.close();
    const win = page.win as Page;
    page.doc.body.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 2, "both ran");
    expect(win.__log).toEqual(["stopdoc", "second click"]);
    const immediate = await parsing({ entry, events: EVENTS_OF_BUILD });
    await immediate.write(imm() + second());
    await immediate.close();
    immediate.doc.body.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, composed: true }));
    await until(() => ((immediate.win as Page).__log?.length ?? 0) >= 1, "the first ran");
    await wait(150);
    expect((immediate.win as Page).__log).toEqual(["imm"]);
  });

  it("every matching listener of a host applies its .prevent, not only the first (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(two());
    await page.close();
    const key = new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true, composed: true });
    expect(page.doc.body.dispatchEvent(key)).toBe(false);
  });

  it("what a sleeping .stop kept from an awake listener below it runs in the replay, in client order (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(wrapOverAwake() + `<script type="module" src="${entry}"></script>`);
    await page.close();
    const win = page.win as Page;
    const leaf = page.doc.querySelector("ek-leaf")!;
    await until(() => !page.registry.has(leaf) && !!win.__loaded?.includes("ek-leaf"), "the leaf woke on load");
    await wait(50);
    let reached = 0;
    page.win.addEventListener("click", () => reached++);
    page.doc.querySelector("button")!.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 2, "both ran");
    await wait(150);
    // The leaf's button handler comes before the ancestor's div, which stops the click: once each, and nothing above hears the original or the replay.
    expect(win.__log).toEqual(["leaf", "wrap"]);
    expect(reached).toBe(0);
  });

  it("the same for a stop at the root of a shadow tree, which the original never got past", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(wrapShadow() + `<script type="module" src="${entry}"></script>`);
    await page.close();
    const win = page.win as Page;
    const leaf = page.doc.querySelector("ek-wrap-shadow")!.shadowRoot!.querySelector("ek-leaf")!;
    await until(() => !page.registry.has(leaf) && !!win.__loaded?.includes("ek-leaf"), "the leaf woke on load");
    await wait(50);
    // Not composed: the window never hears it, and the bootstrap's listener on the root stops it.
    leaf.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await until(() => (win.__log?.length ?? 0) >= 2, "both ran");
    await wait(150);
    expect(win.__log).toEqual(["leaf", "wrap"]);
  });

  it("a handler that was not set when the event was heard runs when the replay reaches it", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(wrapOverAwake() + `<script type="module" src="${entry}"></script>`);
    await page.close();
    const win = page.win as Page & { __delay?: Record<string, number>; __state?: { deaf: boolean } };
    const leaf = page.doc.querySelector("ek-leaf")!;
    await until(() => !page.registry.has(leaf) && !!win.__loaded?.includes("ek-leaf"), "the leaf woke on load");
    win.__delay = { "ek-wrap": 200 };
    win.__state!.deaf = true;
    await wait(50);
    page.doc.querySelector("button")!.dispatchEvent(click());
    await wait(50);
    win.__state!.deaf = false;
    await until(() => (win.__log?.length ?? 0) >= 2, "both ran");
    expect(win.__log).toEqual(["leaf", "wrap"]);
  });

  it("the calls of one event go by phase across hosts: a capture stop of one keeps the bubble listener of another from running (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(ordA() + stopper_());
    await page.close();
    const win = page.win as Page;
    page.doc.body.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 1, "the capture listener ran");
    await wait(200);
    expect(win.__log).toEqual(["capture stop"]);
  });

  it("an event a woken handler dispatches again is not called for a second time for a host that was slow to wake (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(`<div id="t"></div>` + redispatching() + ordB());
    await page.close();
    const win = page.win as Page & { __delay?: Record<string, number> };
    win.__delay = { "ek-ord-b": 150 };
    page.doc.body.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 1, "b ran");
    await wait(300);
    expect(win.__log).toEqual(["bundefined"]);
  });

  it("an awake host's capture listener of the document, which a sleeping .stop at the window kept the event from, is called before the elements' (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(
      stopper() + capclick().replace("<ek-capclick>", '<ek-capclick wake="load">') + `<script type="module" src="${entry}"></script>`,
    );
    await page.close();
    const win = page.win as Page;
    const awakened = page.doc.querySelector("ek-capclick")!;
    await until(() => !page.registry.has(awakened) && !!win.__loaded?.includes("ek-capclick"), "the host woke on load");
    await wait(50);
    page.doc.querySelector("button")!.dispatchEvent(click());
    await until(() => (win.__log?.length ?? 0) >= 2, "both ran");
    await wait(100);
    expect(win.__log).toEqual(["cap click", "stop"]);
  });

  it("a stop an awake handler made itself ends the dispatch again where it ended the original, so the listeners above it do not run (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(plainWrapOverStopLeaf() + `<script type="module" src="${entry}"></script>`);
    await page.close();
    const win = page.win as Page;
    const leaf = page.doc.querySelector("ek-stopleaf")!;
    await until(() => !page.registry.has(leaf) && !!win.__loaded?.includes("ek-stopleaf"), "the leaf woke on load");
    await wait(50);
    page.doc.querySelector("button")!.dispatchEvent(click());
    await until(() => (win.__loaded ?? []).includes("ek-plainwrap"), "the ancestor woke");
    await wait(150);
    expect(win.__log).toEqual(["leaf"]);
  });

  it("a part the original reached, whose handler is gone by the replay, still applies its .stop to the dispatch again (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(onceWrap() + `<script type="module" src="${entry}"></script>`);
    await page.close();
    const win = page.win as Page;
    const leaf = page.doc.querySelector("ek-onceleaf")!;
    await until(() => !page.registry.has(leaf) && !!win.__loaded?.includes("ek-onceleaf"), "the leaf woke on load");
    await wait(50);
    page.doc.querySelector("button")!.dispatchEvent(click());
    await until(() => (win.__loaded ?? []).includes("ek-oncewrap"), "the ancestor woke");
    await wait(150);
    expect(win.__log).toEqual(["leaf"]);
  });

  it("a listener held behind an earlier event still applies its .prevent at once (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(shortcut() + slowKey());
    await page.close();
    const win = page.win as Page & { __delay?: Record<string, number> };
    win.__delay = { "ek-slowkey": 250 };
    const key = () => new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true, composed: true });
    expect(page.doc.body.dispatchEvent(key())).toBe(false);
    const shortcutHost = page.doc.querySelector("ek-shortcut")!;
    await until(() => !page.registry.has(shortcutHost) && !!win.__loaded?.includes("ek-shortcut"), "the shortcut host woke");
    // The slow host has yet to load: this one is held behind the first, and was prevented all the same.
    expect(win.__loaded).not.toContain("ek-slowkey");
    expect(page.doc.body.dispatchEvent(key())).toBe(false);
    await until(() => (win.__log?.length ?? 0) >= 4, "every handler ran");
    expect(win.__log!.filter((one) => one.startsWith("key"))).toEqual(["key k true", "key k true"]);
    expect(win.__log!.filter((one) => one.startsWith("slow"))).toEqual(["slow key", "slow key"]);
  });

  it("a held listener with .prevent.self prevents an event dispatched at the document, and not one that came from an element below it (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(ordA() + preventSelf());
    await page.close();
    const win = page.win as Page & { __delay?: Record<string, number> };
    win.__delay = { "ek-ord-a": 300 };
    page.doc.body.dispatchEvent(click());
    const host = page.doc.querySelector("ek-preventself")!;
    await until(() => !page.registry.has(host) && !!win.__loaded?.includes("ek-preventself"), "the prevent host woke");
    // The slow host has yet to load: this host is awake and the next events are held behind the first.
    expect(win.__loaded).not.toContain("ek-ord-a");
    const below = click();
    page.doc.body.dispatchEvent(below);
    expect(below.defaultPrevented).toBe(false);
    const atDocument = click();
    page.doc.dispatchEvent(atDocument);
    expect(atDocument.defaultPrevented).toBe(true);
    await until(() => (win.__log ?? []).filter((one) => one === "prevent self").length >= 1, "the held listener ran");
    await wait(400);
    expect(win.__loaded).toContain("ek-ord-a");
  });

  it("a held listener of a host that has left the page before its event's turn is not called, since its handler is torn down (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(ordA() + ordB());
    await page.close();
    const win = page.win as Page & { __delay?: Record<string, number> };
    win.__delay = { "ek-ord-a": 300 };
    const numbered = (n: number) => Object.assign(click(), { n });
    page.doc.body.dispatchEvent(numbered(1));
    await wait(100);
    page.doc.body.dispatchEvent(numbered(2));
    await wait(50);
    page.doc.querySelector("ek-ord-b")!.remove();
    await until(() => (win.__log?.length ?? 0) >= 2, "a ran");
    await wait(200);
    expect(win.__log).toEqual(["a1", "a2"]);
  });

  it("an event a handler dispatches during an earlier event's replay runs where the handler dispatched it, before the events queued after (SSR-26)", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(nester() + qHost());
    await page.close();
    const win = page.win as Page & { __delay?: Record<string, number> };
    win.__delay = { "ek-qhost": 300 };
    page.doc.body.dispatchEvent(click());
    await wait(50);
    page.doc.body.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, composed: true }));
    await until(() => (win.__log?.length ?? 0) >= 4, "every handler ran");
    await wait(100);
    expect(win.__log).toEqual(["n click", "q keydown", "q click", "q keyup"]);
  });
});
