/**
 * A resumable page end to end in Chrome (SSR-28, SSR-29): the page is parsed with the head bootstrap and loads no element
 * module until an event reaches a host; the wake loads that host's module, the element adopts the server's nodes, and the
 * event is replayed once. The runtime and the elements run in the page's own window, as an app's would.
 */
import { describe, it, expect, afterEach } from "vitest";
import { fnv1a } from "../../../src/resume/wire.ts";
import {
  EVENTS_OF_BUILD,
  selfHost,
  card,
  events,
  image,
  plainImage,
  selfSlot,
  slotSelf,
  rows,
  closed,
  selfPrevent,
  shadowChange,
  stopper,
  wheel,
  filesList,
  hello,
  inBrowser,
  nested,
  parsing,
  pin,
  script,
  type Parsed,
} from "./resume_pages.ts";

afterEach(() => document.querySelectorAll("iframe").forEach((frame) => frame.remove()));

const entry = new URL("./resume_entry.ts", import.meta.url).href;

type Page = Parsed["win"] & { __log?: string[]; __loaded?: string[]; __state: { files: string[] } };
const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, what: string) {
  for (let i = 0; i < 200 && !condition(); i++) await wait(25);
  expect(condition(), what).toBe(true);
}

describe.skipIf(!inBrowser)("a page that loads no element until an event wakes one (SSR-28)", () => {
  it("loads one module for a click, adopts the host's nodes, and replays the click once", async () => {
    const page = await parsing({ entry });
    await page.write(hello() + pin());
    await page.close();
    const win = page.win as Page;
    const [form, button] = [page.doc.querySelector("form")!, page.doc.querySelector("button")!];
    expect(win.__loaded).toBeUndefined();
    expect(win.customElements.get("ek-pin")).toBeUndefined();

    button.click();
    await until(() => (win.__log?.length ?? 0) >= 2, "the handlers ran");
    await wait(100);
    // The click ran its handler once, and the submit it made ran its own once, not once for the native event and once for each replay.
    expect(win.__log).toEqual(["pin", "save"]);
    expect(win.__loaded).toEqual(["ek-pin"]);
    expect(page.doc.querySelector("form")).toBe(form);
    expect(page.doc.querySelector("button")).toBe(button);
    // The other host is asleep still, with its script gone and its record kept.
    expect(win.customElements.get("ek-hello")).toBeUndefined();
    expect(page.registry.has(page.doc.querySelector("ek-hello")!)).toBe(true);
    expect(page.registry.has(page.doc.querySelector("ek-pin")!)).toBe(false);
  });

  it("SSR-30: an event the build lists wakes the host and replays: a dblclick, and a custom event that bubbles composed", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(events());
    await page.close();
    const win = page.win as Page;
    const p = page.doc.querySelector("p")!;
    expect(win.__loaded).toBeUndefined();
    p.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, composed: true, cancelable: true }));
    await until(() => (win.__log?.length ?? 0) >= 1, "the dblclick ran its handler");
    expect(win.__loaded).toEqual(["ek-events"]);
    expect(page.doc.querySelector("p")).toBe(p);
    expect(page.registry.has(page.doc.querySelector("ek-events")!)).toBe(false);
    // The host is awake: the next event is the handler's, once, with no wake.
    p.dispatchEvent(new CustomEvent("pick", { bubbles: true, composed: true }));
    await until(() => win.__log!.length >= 2, "the custom event ran its handler");
    await wait(100);
    expect(win.__log).toEqual(["dbl", "pick"]);
  });

  it("SSR-30: the same page without the build's list hears neither: its bootstrap is the ten", async () => {
    const page = await parsing({ entry });
    await page.write(events());
    await page.close();
    const win = page.win as Page;
    page.doc.querySelector("p")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, composed: true }));
    await wait(150);
    expect(win.__loaded).toBeUndefined();
  });

  it("SSR-30: a change inside a shadow root, which stops at the root, wakes a sleeping host and replays", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(shadowChange());
    await page.close();
    const win = page.win as Page;
    const input = page.doc.querySelector("ek-shadow-change")!.shadowRoot!.querySelector("input")!;
    expect(win.__loaded).toBeUndefined();
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => (win.__log?.length ?? 0) >= 1, "the change ran its handler");
    await wait(100);
    expect(win.__log).toEqual(["change"]);
    expect(win.__loaded).toEqual(["ek-shadow-change"]);
    expect(page.doc.querySelector("ek-shadow-change")!.shadowRoot!.querySelector("input")).toBe(input);
  });

  it("SSR-30: a .stop stops the visitor's own event before the wake, so a listener above never hears it, as in a client render", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(stopper());
    await page.close();
    const win = page.win as Page;
    // A listener below the bootstrap's in the capture phase hears the visitor's own click, unless it is stopped.
    let heard = 0;
    page.doc.body.addEventListener("click", () => heard++, true);
    page.doc.querySelector("button")!.click();
    await until(() => (win.__log?.length ?? 0) >= 1, "the handler ran");
    await wait(100);
    // A client render runs the button's handler and not the section's: the click is stopped where the button binds it.
    expect(win.__log).toEqual(["stop"]);
    // Only the replay reached it: as many times as in a client render.
    expect(heard).toBe(1);
  });

  it("SSR-30: a .prevent with .self prevents the default only for a click on the element itself", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(selfPrevent());
    await page.close();
    const click = () => new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
    // dispatchEvent answers false for a click whose default was prevented by the time it returns: the visitor's own, before any code.
    expect(page.doc.querySelector("a")!.dispatchEvent(click())).toBe(true);
    expect(page.doc.querySelector("div")!.dispatchEvent(click())).toBe(false);
  });

  it("SSR-30: a .stop.self on a shadow host counts a click from inside its root as the host's own, as the client does", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(selfHost());
    await page.close();
    let heard = 0;
    page.doc.body.addEventListener("click", () => heard++);
    const inner = page.doc.querySelector("ek-shadow-change")!.shadowRoot!.querySelector("button")!;
    inner.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    // Stopped at the document's capture: the body's bubbling listener never heard the visitor's own click.
    expect(heard).toBe(0);
  });

  it("SSR-30: .self does not take a light child slotted into a component for the component itself", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(selfSlot());
    await page.close();
    const click = () => new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
    const host = page.doc.querySelector("ek-shadow-change")!;
    // dispatchEvent answers false for a click whose default was prevented before any code loaded.
    expect(page.doc.querySelector("a")!.dispatchEvent(click())).toBe(true);
    expect(host.dispatchEvent(click())).toBe(false);
    expect(host.shadowRoot!.querySelector("button")!.dispatchEvent(click())).toBe(false);
  });

  it("SSR-30: .self on a <slot> is not a click on what is slotted into it", async () => {
    const page = await parsing({ events: EVENTS_OF_BUILD });
    await page.write(slotSelf());
    await page.close();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
    expect(page.doc.querySelector("a")!.dispatchEvent(click)).toBe(true);
  });

  it("SSR-30: an event of the build's own wakes only a host that binds it, and a load that is not its own wakes none", async () => {
    const page = await parsing({ events: EVENTS_OF_BUILD });
    await page.write(pin() + events() + plainImage());
    await page.close();
    await wait(100);
    const win = page.win as Page & { __woken: { type: string }[] };
    page.doc.querySelector("button")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, composed: true }));
    await wait(50);
    // The image loaded, its host binds no load, and the pointer moved over a host that binds no mousemove.
    expect(win.__woken).toEqual([]);
    // dblclick is bound by one host: it is the one on the path.
    page.doc.querySelector("ek-events p")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, composed: true }));
    await wait(50);
    expect(win.__woken).toEqual([{ type: "dblclick", path: expect.any(Number) }]);
  });

  it("SSR-30: a load event wakes the host that binds it: the document hears what the window does not", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(image());
    await page.close();
    const win = page.win as Page;
    await until(() => (win.__log?.length ?? 0) >= 1, "the load ran its handler");
    expect(win.__log).toEqual(["load"]);
    expect(win.__loaded).toEqual(["ek-img"]);
  });

  it("SSR-30: a .prevent on a wheel prevents before the wake: the bootstrap's listener is not passive", async () => {
    const page = await parsing({ entry, events: EVENTS_OF_BUILD });
    await page.write(wheel());
    await page.close();
    const win = page.win as Page;
    const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, composed: true });
    page.doc.querySelector("p")!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    await until(() => (win.__log?.length ?? 0) >= 1, "the wheel ran its handler");
  });

  it("replays events in the order they happened, each once", async () => {
    const page = await parsing({ entry });
    await page.write(pin() + pin());
    await page.close();
    const win = page.win as Page;
    const buttons = [...page.doc.querySelectorAll("button")];
    // Both reach sleeping hosts before the module has loaded.
    buttons[0].dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
    buttons[1].dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
    await until(() => (win.__log?.length ?? 0) >= 2, "the handlers ran");
    await wait(100);
    expect(win.__log).toEqual(["pin", "save", "pin", "save"]);
    expect(win.__loaded).toEqual(["ek-pin"]);
  });

  it("11. an injected element stales its host only: it is drawn again, the event for the old node is dropped, and the other host works", async () => {
    const page = await parsing({ entry });
    await page.write(`<ek-pin><form><button>Pin</button></form>`);
    page.doc.querySelector("ek-pin")!.prepend(page.doc.createElement("div"));
    await page.write(
      `${script({
        v: 7,
        c: 2,
        s: 630434245,
        p: [
          { k: 3, a: [0], n: 3, e: 1 },
          { k: 3, a: [0, 0], n: 0 },
        ],
      })}</ek-pin>${pin()}`,
    );
    await page.close();
    const win = page.win as Page;
    const [stale, good] = [...page.doc.querySelectorAll("ek-pin")];
    expect(page.registry.get(stale)).toBe(0);
    const staleButton = stale.querySelector("button")!;
    const goodButton = good.querySelector("button")!;
    // A stale host has no handlers to stop the browser's own submit: the page would navigate, so the test stops it.
    page.doc.addEventListener("submit", (e) => e.preventDefault());
    staleButton.click();
    await until(() => win.customElements.get("ek-pin") !== undefined, "the module loaded");
    await wait(100);
    expect(page.errors).toEqual([]);
    // The module defined the element for both hosts: the stale one was cleared and drawn again, the other adopted.
    expect(stale.querySelector("button")).not.toBe(staleButton);
    expect(stale.querySelector("div")).toBeNull();
    expect(good.querySelector("button")).toBe(goodButton);
    goodButton.click();
    await wait(50);
    expect(win.__log).toEqual(["pin", "save"]);
  });

  it("BLD-18: replays a click through the modifiers of its handlers: .capture runs first and .self does not run for a click below it", async () => {
    const page = await parsing({ entry });
    const markup = `<ek-stop><section><div><button>Go</button></div></section>${script({
      v: 7,
      c: 17,
      s: fnv1a("section,div,button"),
      p: [
        { k: 3, a: [0], n: 0 },
        { k: 3, a: [0, 0], n: 0 },
        { k: 3, a: [0, 0, 0], n: 0 },
      ],
    })}</ek-stop>`;
    await page.write(markup);
    await page.close();
    const win = page.win as Page;
    const [section, button] = [page.doc.querySelector("section")!, page.doc.querySelector("button")!];
    button.click();
    await until(() => (win.__log?.length ?? 0) >= 2, "the handlers ran");
    await wait(100);
    expect(win.__log).toEqual(["capture", "button"]);
    expect(page.doc.querySelector("section")).toBe(section);
    expect(page.doc.querySelector("button")).toBe(button);
    expect(page.errors).toEqual([]);
  });

  it("6. a keyed repeat resumes, then reorders, inserts and removes", async () => {
    const page = await parsing({ entry });
    await page.write(filesList());
    await page.close();
    const win = page.win as Page;
    const [notes, todo] = [...page.doc.querySelectorAll("li")];
    notes.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
    await until(() => win.__state !== undefined && page.registry.has(page.doc.querySelector("ek-files-list")!) === false, "adopted");
    expect([...page.doc.querySelectorAll("li")]).toEqual([notes, todo]);
    win.__state.files = ["todo.md", "notes.md"];
    await wait();
    expect([...page.doc.querySelectorAll("li")]).toEqual([todo, notes]);
    win.__state.files = ["new.md", "notes.md"];
    await wait();
    const items = [...page.doc.querySelectorAll("li")];
    expect(items.map((li) => li.textContent)).toEqual(["new.md", "notes.md"]);
    expect(items[1]).toBe(notes);
    win.__state.files = [];
    await wait();
    expect(page.doc.querySelectorAll("li")).toHaveLength(0);
  });

  it("BLD-16: rows written directly in a table are parsed into a tbody, adopted with their nodes kept, then lie directly in the table and update", async () => {
    const page = await parsing({ entry });
    await page.write(rows());
    await page.close();
    const win = page.win as Page;
    const [notes, todo] = [...page.doc.querySelectorAll("tr")];
    expect(page.doc.querySelector("tbody")).not.toBeNull();
    notes.querySelector("td")!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
    await until(() => win.__state !== undefined && page.registry.has(page.doc.querySelector("ek-rows")!) === false, "adopted");
    // The live tree is a client render's: the rows are children of the table, the same nodes.
    expect(page.doc.querySelector("tbody")).toBeNull();
    expect([...page.doc.querySelectorAll("table > tr")]).toEqual([notes, todo]);
    win.__state.files = ["todo.md", "new.md"];
    await wait();
    const now = [...page.doc.querySelectorAll("table > tr")];
    expect(now.map((tr) => tr.textContent)).toEqual(["todo.md", "new.md"]);
    expect(now[0]).toBe(todo);
    expect(win.__log ?? []).toContain("row notes.md");
    win.__state.files = ["notes.md", "todo.md"];
  });

  it("a closed shadow root is adopted through the element's own internals, keeps the server's nodes and updates (SSR-26)", async () => {
    const page = await parsing({ entry });
    const win = page.win as Page & { HTMLElement: typeof HTMLElement; __roots?: ShadowRoot[] };
    // Nothing outside the element reaches a closed root; the page's own window records what the element is given.
    const attach = win.HTMLElement.prototype.attachInternals;
    win.__roots = [];
    win.HTMLElement.prototype.attachInternals = function (this: HTMLElement) {
      const internals = attach.call(this);
      if (internals.shadowRoot) win.__roots!.push(internals.shadowRoot);
      return internals;
    };
    await page.write(closed(entry));
    await page.close();
    const host = page.doc.querySelector("ek-closed")!;
    expect(host.shadowRoot).toBeNull();
    // The host wakes on load: no event is needed, and the bootstrap holds no listener for what is inside.
    await until(() => page.registry.has(host) === false && win.__roots!.length > 0, "adopted");
    const h3 = win.__roots![0].querySelector("h3")!;
    expect(h3.hasAttribute("data-server")).toBe(true);
    // A host inside the root is read by the element that owns it, and wakes on load, as the host around it.
    await until(() => win.__loaded?.includes("ek-hello") ?? false, "the host inside the closed root woke");
    h3.click();
    expect(win.__log).toEqual(["closed"]);
    win.__state.files = ["todo.md"];
    await wait();
    expect(h3.textContent).toBe("todo.md");
    win.__state.files = ["notes.md", "todo.md"];
  });

  it("7. a click in a nested host wakes it and the host around it", async () => {
    const page = await parsing({ entry });
    await page.write(nested());
    await page.close();
    const win = page.win as Page;
    page.doc.querySelector("button")!.click();
    await until(() => (win.__loaded?.length ?? 0) >= 2, "both modules loaded");
    expect([...win.__loaded!].sort()).toEqual(["ek-files-list", "ek-pin"]);
    await wait(100);
    expect(page.errors).toEqual([]);
  });

  it("8. a click inside a shadow root wakes its host", async () => {
    const page = await parsing({ entry });
    await page.write(card());
    await page.close();
    const win = page.win as Page;
    const h3 = page.doc.querySelector("ek-card")!.shadowRoot!.querySelector("h3")!;
    h3.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
    await until(() => win.__loaded !== undefined, "the module of the host was asked for");
    expect(win.__loaded).toEqual(["ek-card"]);
  });

  it("10. two streamed chunks: the first host wakes while the second is in flight, and a script cut by a chunk waits for its end", async () => {
    const page = await parsing({ entry });
    const first = pin();
    const state = (id: string, text: string) => `<script type="application/json" id="${id}">${text}</script>`;
    await page.write(first + state("earkeep-state", '{"/::A":{"n":1}}'));
    const [one] = [...page.doc.querySelectorAll("ek-pin")];
    expect(page.registry.get(one)).toMatchObject({ c: 2 });
    // The first host wakes with its chunk alone.
    one.querySelector("button")!.click();
    const win = page.win as Page;
    await until(() => win.__loaded !== undefined, "the first host woke");
    // The second chunk ends inside the host's script: nothing is known of it yet.
    const second = hello("Grace");
    const cut = second.indexOf('"p":[') + 3;
    await page.write(second.slice(0, cut));
    const grace = page.doc.querySelector("ek-hello")!;
    expect(page.registry.has(grace)).toBe(false);
    await page.write(second.slice(cut) + state("earkeep-state-2", '{"/::B":{"n":2}}'));
    expect(page.registry.get(grace)).toMatchObject({ c: 0, s: 4111221743 });
    await page.close();
    expect(page.errors).toEqual([]);
    expect(page.doc.querySelector("#earkeep-state-2")!.textContent).toBe('{"/::B":{"n":2}}');
  });

  it("wake=load wakes a host as the runtime loads, with no event", async () => {
    const page = await parsing({ entry });
    await page.write(pin().replace("<ek-pin>", '<ek-pin wake="load">'));
    await page.write(`<script type="module" src="${entry}"></script>`);
    await page.close();
    const win = page.win as Page;
    await until(() => win.__loaded !== undefined, "the host woke by itself");
    expect(win.__loaded).toEqual(["ek-pin"]);
    expect(page.errors).toEqual([]);
  });

  it("wake=visible waits until the host scrolls into view", async () => {
    const page = await parsing({ entry });
    await page.write(`<div style="height:4000px"></div>` + pin().replace("<ek-pin>", '<ek-pin wake="visible">'));
    await page.write(`<script type="module" src="${entry}"></script>`);
    await page.close();
    const win = page.win as Page;
    await wait(300);
    expect(win.__loaded).toBeUndefined();
    win.scrollTo(0, 4000);
    await until(() => win.__loaded !== undefined, "the host woke when seen");
    expect(win.__loaded).toEqual(["ek-pin"]);
  });

  /** A host of tag index `c` with a button that has an event part, and the host's script. */
  const withButton = (tag: string, c: number, inner = "<button>B</button>", sig = fnv1a("button")) =>
    `<${tag}>${inner}${script({ v: 7, c, s: sig, p: [{ k: 3, a: [0], n: 0 }] })}</${tag}>`;

  it("12. a host that never takes over its drawing is given up on: the event replays once, not for ever", async () => {
    const page = await parsing({ entry });
    await page.write(withButton("ek-inert", 9));
    await page.close();
    const win = page.win as Page;
    const host = page.doc.querySelector("ek-inert")!;
    let clicks = 0;
    page.doc.querySelector("button")!.addEventListener("click", () => clicks++);
    page.doc.querySelector("button")!.click();
    await until(() => win.__loaded !== undefined, "the module was asked for");
    await wait(1200);
    // The visitor's click, and its replay.
    expect(clicks).toBe(2);
    expect(page.registry.has(host)).toBe(false);
  });

  it("13. a host whose setup fails is not asleep any more: the event replays once", async () => {
    const page = await parsing({ entry });
    await page.write(withButton("ek-broken", 10));
    await page.close();
    const win = page.win as Page;
    let clicks = 0;
    page.doc.querySelector("button")!.addEventListener("click", () => clicks++);
    page.doc.querySelector("button")!.click();
    await until(() => win.__loaded !== undefined, "the module was asked for");
    await wait(300);
    expect(clicks).toBe(2);
    expect(page.registry.has(page.doc.querySelector("ek-broken")!)).toBe(false);
    expect(page.errors.some((e) => e.includes("a bug"))).toBe(true);
  });

  it("14. a host the server could not describe is drawn again in the browser, as the page loads", async () => {
    const page = await parsing({ entry });
    // The writer's script for a host it skipped: the stale signature, and wake="load".
    await page.write(
      `<ek-skip wake="load"><div>the server's drawing, which holds <ek-pin><button>x</button></ek-pin></div>${script({ v: 7, c: 12, s: -1, p: [] })}</ek-skip>`,
    );
    await page.write(`<script type="module" src="${entry}"></script>`);
    await page.close();
    const win = page.win as Page;
    await until(() => win.__loaded !== undefined, "the host woke by itself");
    const host = page.doc.querySelector("ek-skip")!;
    await until(() => host.textContent === "drawn in the browser", "the host drew itself again");
    expect(host.querySelector("div")).toBeNull();
    expect(page.errors).toEqual([]);
  });

  it("15. the replayed click leaves a checkbox as the visitor set it, and the handler sees that", async () => {
    const page = await parsing({ entry });
    await page.write(withButton("ek-check", 11, '<input type="checkbox">', fnv1a("input")));
    await page.close();
    const win = page.win as Page;
    const input = page.doc.querySelector("input")!;
    input.click();
    expect(input.checked).toBe(true);
    await until(() => (win.__log?.length ?? 0) >= 1, "the handler ran");
    await wait(100);
    expect(win.__log).toEqual(["checked true"]);
    expect(input.checked).toBe(true);
    // And the next click, a visitor's own, unchecks it for the handler as usual.
    input.click();
    await wait(50);
    expect(win.__log).toEqual(["checked true", "checked false"]);
    expect(input.checked).toBe(false);
  });

  it("18. a host the server could not describe keeps the children it was given, and draws its own beside them", async () => {
    const page = await parsing({ entry });
    // What the writer sends for a light-DOM host that was given children: only those, signed as they are, flagged `u`.
    await page.write(
      `<ek-skip wake="load"><span id="given">given</span> and text${script({ v: 7, c: 12, s: fnv1a("span"), u: 1, p: [] })}</ek-skip>`,
    );
    await page.write(`<script type="module" src="${entry}"></script>`);
    await page.close();
    const win = page.win as Page;
    await until(() => win.__loaded !== undefined, "the host woke by itself");
    const host = page.doc.querySelector("ek-skip")!;
    const given = page.doc.querySelector("#given")!;
    await until(() => host.querySelector("p") !== null, "the host drew its own");
    expect(page.doc.querySelector("#given")).toBe(given);
    expect(host.textContent).toContain("given and text");
    expect(host.textContent).toContain("drawn in the browser");
    expect(page.registry.has(host)).toBe(false);
    expect(page.errors).toEqual([]);
  });

  it("19. a click on a host inside one that is drawn again wakes the outer host first, and the replay does not wait for the inner", async () => {
    const page = await parsing({ entry });
    await page.write(`<ek-skip>${pin()}${script({ v: 7, c: 12, s: -1, p: [] })}</ek-skip>${pin()}`);
    await page.close();
    const win = page.win as Page;
    const [inner, other] = [...page.doc.querySelectorAll("button")];
    inner.click();
    await until(() => page.doc.querySelector("ek-skip")!.textContent === "drawn in the browser", "the outer host drew itself again");
    // The inner host left the page with the outer's drawing: it was never loaded, and the click has no target to replay to.
    expect(win.__loaded).toEqual(["ek-skip"]);
    expect(win.__log ?? []).toEqual([]);
    // The queue is free: the next event is replayed at once, not after the patience (400 ms in the test page).
    const started = Date.now();
    other.click();
    await until(() => (win.__log?.length ?? 0) >= 2, "the next event replayed");
    expect(Date.now() - started).toBeLessThan(350);
    expect(win.__log).toEqual(["pin", "save"]);
  });

  it("20. a default prevented inside a repeat's item is prevented before the module loads", async () => {
    const page = await parsing({ entry });
    // The writer lists a part's own path from the host for a `.prevent` inside a repeat: the form is [ul, li, form].
    await page.write(
      `<ek-pin><ul><li><form><button>Pin</button></form></li></ul>${script({
        v: 7,
        c: 2,
        s: fnv1a("ul,li,form,button"),
        p: [{ k: 3, a: [0, 0, 0], n: 3, e: 1 }],
      })}</ek-pin>`,
    );
    await page.close();
    const win = page.win as Page;
    let prevented: boolean | undefined;
    // After the bootstrap's listener (it is the window's, in the capture phase): what is left of the event's default.
    page.doc.addEventListener("submit", (event) => {
      prevented ??= event.defaultPrevented;
      event.preventDefault();
    });
    expect(win.__loaded).toBeUndefined();
    page.doc.querySelector("button")!.click();
    await wait(50);
    expect(prevented).toBe(true);
  });

  it("21. a host whose adoption fails draws again at once, and the hosts it takes with it are not waited for", async () => {
    const page = await parsing({ entry });
    // The server's drawing is not what the element draws (a <span>, not a <p>), and holds a host that never takes over its own.
    await page.write(
      `<ek-hello><span>x</span>${withButton("ek-inert", 9)}${script({ v: 7, c: 0, s: fnv1a("span,ek-inert"), p: [] })}</ek-hello>`,
    );
    await page.close();
    const inert = page.doc.querySelector("ek-inert")!;
    page.doc.querySelector("button")!.click();
    await until(() => page.doc.querySelector("ek-hello p") !== null, "the host drew itself again");
    // Not after the patience (400 ms in the test page): the mismatch took the inner host off the page, and released what waited for it.
    expect(page.registry.has(inert)).toBe(false);
    expect(inert.isConnected).toBe(false);
  });

  it("16. a script of another type that names earkeep is no host script", async () => {
    const page = await parsing({ entry });
    await page.write(`<div id="d"><script type="text/x-earkeep-template">{"a":1}</script></div>`);
    expect(page.doc.querySelector("#d script")).not.toBeNull();
    expect(page.registry.has(page.doc.querySelector("#d")!)).toBe(false);
  });

  it("17. a click on a page with no sleeping host wakes nothing, and a host script that comes after the parse is left alone", async () => {
    const page = await parsing({ entry });
    await page.write(`<p id="p">plain</p>`);
    await page.close();
    page.doc.querySelector("#p")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await wait(100);
    expect(page.win.__woken).toEqual([]);
    // The observer is done at the first change after the page is parsed: the first script put in then is seen, the next is nobody's.
    const put = async () => {
      const host = page.doc.createElement("ek-hello");
      host.innerHTML = `<p>x</p>${script({ v: 7, c: 0, s: 4111221743, p: [] })}`;
      page.doc.body.append(host);
      await wait(100);
      return host;
    };
    const first = await put();
    const second = await put();
    expect(page.registry.has(first)).toBe(true);
    expect(page.registry.has(second)).toBe(false);
  });
});
