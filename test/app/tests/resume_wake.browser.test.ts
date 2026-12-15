/**
 * A resumable page end to end in Chrome (SSR-28, SSR-29): the page is parsed with the head bootstrap and loads no element
 * module until an event reaches a host; the wake loads that host's module, the element adopts the server's nodes, and the
 * event is replayed once. The runtime and the elements run in the page's own window, as an app's would.
 */
import { describe, it, expect, afterEach } from "vitest";
import { card, filesList, hello, inBrowser, nested, parsing, pin, script, type Parsed } from "./resume_pages.ts";

afterEach(() => document.querySelectorAll("iframe").forEach((frame) => frame.remove()));

const entry = new URL("./resume_entry.ts", import.meta.url).href;

type Page = Parsed["win"] & { __log?: string[]; __loaded?: string[]; __state: { files: string[] } };
const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, what: string) {
  for (let i = 0; i < 200 && !condition(); i++) await wait(25);
  expect(condition(), what).toBe(true);
}

describe.skipIf(!inBrowser)("a page that loads no element until an event wakes one", () => {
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
});
