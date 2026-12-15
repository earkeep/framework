/**
 * The head bootstrap (SSR-29): what it makes of each of the doc's examples while the browser's parser delivers them, in real
 * Chrome (an iframe the test writes into, chunk by chunk).
 */
import { describe, it, expect, afterEach } from "vitest";
import { card, filesList, hello, inBrowser, link, nested, panel, parsing, pin, script, summary, table } from "./resume_pages.ts";

afterEach(() => document.querySelectorAll("iframe").forEach((frame) => frame.remove()));

interface Record_ {
  v: number;
  c: number;
  s: number;
  o?: number[];
  p: { k: number; x: Node; n?: number; q?: unknown[] }[];
}

describe.skipIf(!inBrowser)("the bootstrap resolves each host as its script arrives (SSR-29)", () => {
  it("1. a text part: the record holds the node of the part's path, and the script is gone", async () => {
    const page = await parsing();
    await page.write(hello());
    const host = page.doc.querySelector("ek-hello")!;
    const record = page.registry.get(host) as Record_;
    expect(record.c).toBe(0);
    expect(record.p[0].x).toBe(host.children[0]);
    expect(host.querySelector("script")).toBeNull();
    expect(host.children).toHaveLength(1);
  });

  it("leaves the page's other data scripts alone: the state, and JSON-LD", async () => {
    const page = await parsing();
    const state = '<script type="application/json" id="earkeep-state">{"a":1}</script>';
    const ld = '<script type="application/ld+json">{"@context":"https://schema.org"}</script>';
    await page.write(hello() + state + ld);
    expect(page.doc.querySelectorAll("script[type]")).toHaveLength(2);
    expect(page.doc.getElementById("earkeep-state")!.textContent).toBe('{"a":1}');
  });

  it("2. an attribute part and 3. event parts keep their name index and resolve their nodes", async () => {
    const page = await parsing();
    await page.write(link() + pin());
    const a = page.doc.querySelector("ek-link a");
    expect((page.registry.get(page.doc.querySelector("ek-link")!) as Record_).p[0]).toMatchObject({ k: 1, n: 0, x: a });
    const record = page.registry.get(page.doc.querySelector("ek-pin")!) as Record_;
    expect(record.p.map((part) => [part.k, part.n, part.x.nodeName])).toEqual([
      [3, 3, "FORM"],
      [3, 0, "BUTTON"],
    ]);
  });

  it("4. two text parts in one gap share their base node", async () => {
    const page = await parsing();
    await page.write(summary());
    const record = page.registry.get(page.doc.querySelector("ek-summary")!) as Record_;
    expect(record.p.map((part) => part.x.nodeName)).toEqual(["H2", "H2"]);
  });

  it("5. a conditional and 6. a repeat resolve the node that holds the range", async () => {
    const page = await parsing();
    await page.write(panel(true) + panel(false) + filesList());
    const [open, closed] = [...page.doc.querySelectorAll("ek-panel")].map((el) => page.registry.get(el) as Record_);
    expect(open.p[0].x.nodeName).toBe("SECTION");
    expect(open.p[0].q).toHaveLength(1);
    expect(closed.p[0].x.nodeName).toBe("SECTION");
    const list = page.registry.get(page.doc.querySelector("ek-files-list")!) as Record_;
    expect(list.o).toEqual([0, 1]);
    expect(list.p[0].x.nodeName).toBe("UL");
  });

  it("7. a nested host resolves before its parent, and each has its own record", async () => {
    const page = await parsing();
    await page.write(nested());
    const outer = page.doc.querySelector("ek-files-list")!;
    const inner = page.doc.querySelector("ek-pin")!;
    expect((page.registry.get(inner) as Record_).p[0].x).toBe(inner.children[0]);
    expect((page.registry.get(outer) as Record_).p[0].x).toBe(inner);
  });

  it("8. a shadow-root host: -1 enters the shadow root, and the adopted style counts in the signature", async () => {
    const page = await parsing();
    await page.write(card());
    const host = page.doc.querySelector("ek-card")!;
    const record = page.registry.get(host) as Record_;
    expect(record.p[0].x).toBe(host.shadowRoot!.children[1]);
    expect(record.p[0].x.nodeName).toBe("H3");
  });

  it("8b. a host inside another host's shadow root, which the document's observer cannot see", async () => {
    const page = await parsing();
    const inner = `<ek-hello><p>Ada</p>${script({ v: 7, c: 0, s: 4111221743, p: [{ k: 0, a: [0], g: 0, f: 0 }] })}</ek-hello>`;
    await page.write(
      `<ek-card><template shadowrootmode="open"><h3>Notes</h3>${inner}</template>${script({
        v: 7,
        c: 6,
        s: (await import("../../../src/resume/wire.ts")).fnv1a("h3,ek-hello"),
        p: [{ k: 0, a: [-1, 0], g: 0, f: 0 }],
      })}</ek-card>`,
    );
    const host = page.doc.querySelector("ek-card")!;
    const nestedHello = host.shadowRoot!.querySelector("ek-hello")!;
    expect((page.registry.get(nestedHello) as Record_).p[0].x).toBe(nestedHello.children[0]);
    expect((page.registry.get(host) as Record_).p[0].x).toBe(host.shadowRoot!.children[0]);
  });

  it("9. a table: the path counts the tbody the parser inserted", async () => {
    const page = await parsing();
    await page.write(table());
    expect((page.registry.get(page.doc.querySelector("ek-table")!) as Record_).p[0].x.nodeName).toBe("TD");
  });

  it("10. two hosts of one script each", async () => {
    const page = await parsing();
    await page.write(hello("Ada") + hello("Grace"));
    for (const host of page.doc.querySelectorAll("ek-hello")) expect((page.registry.get(host) as Record_).c).toBe(0);
  });
});

describe.skipIf(!inBrowser)("what the bootstrap leaves alone, and what makes a host stale (SSR-29)", () => {
  it("11. an element injected before the host's script is parsed makes that host stale, and only that host", async () => {
    const page = await parsing();
    await page.write(`<ek-hello><p>Ada</p>`);
    page.doc.querySelector("ek-hello")!.prepend(page.doc.createElement("div"));
    await page.write(`${script({ v: 7, c: 0, s: 4111221743, p: [{ k: 0, a: [0], g: 0, f: 0 }] })}</ek-hello>${hello("Grace")}`);
    const [first, second] = [...page.doc.querySelectorAll("ek-hello")];
    expect(page.registry.get(first)).toBe(0);
    expect((page.registry.get(second) as Record_).c).toBe(0);
    expect(first.querySelector("script")).toBeNull();
  });

  it("does not mind a comment, a text node or an element outside every host", async () => {
    const page = await parsing();
    await page.write(`<ek-hello><p>Ada</p>`);
    const host = page.doc.querySelector("ek-hello")!;
    host.append(page.doc.createComment("note"), page.doc.createTextNode(" "));
    page.doc.body.prepend(page.doc.createElement("div"));
    await page.write(`${script({ v: 7, c: 0, s: 4111221743, p: [{ k: 0, a: [0], g: 0, f: 0 }] })}</ek-hello>`);
    expect(page.registry.get(host)).toMatchObject({ c: 0 });
  });

  it("waits for a script split across two chunks, and takes it once", async () => {
    const page = await parsing();
    const json = JSON.stringify({ v: 7, c: 0, s: 4111221743, p: [{ k: 0, a: [0], g: 0, f: 0 }] });
    await page.write(`<ek-hello><p>Ada</p><script type="application/earkeep+json">${json.slice(0, 20)}`);
    const host = page.doc.querySelector("ek-hello")!;
    expect(page.registry.has(host)).toBe(false);
    await page.write(`${json.slice(20)}</script></ek-hello>`);
    expect(page.registry.get(host)).toMatchObject({ c: 0 });
    expect(host.querySelector("script")).toBeNull();
  });

  it("makes a host stale when its signature does not hold, or its script has no signature or parts", async () => {
    const page = await parsing();
    await page.write(`<ek-hello><p>Ada</p>${script({ v: 7, c: 0, s: 1, p: [] })}</ek-hello>`);
    await page.write(`<ek-hello><p>Ada</p>${script({ v: 7 })}</ek-hello>`);
    await page.write(`<ek-hello><p>Ada</p>${script({ v: 7, c: 0, s: 4111221743 })}</ek-hello>`);
    for (const host of page.doc.querySelectorAll("ek-hello")) expect(page.registry.get(host)).toBe(0);
  });

  it("makes a host stale when a path leads through a node that is not there", async () => {
    const page = await parsing();
    await page.write(`<ek-hello><p>Ada</p>${script({ v: 7, c: 0, s: 4111221743, p: [{ k: 0, a: [3, 0], g: 0, f: 0 }] })}</ek-hello>`);
    expect(page.registry.get(page.doc.querySelector("ek-hello")!)).toBe(0);
  });

  it("stops observing after the parser is done", async () => {
    const page = await parsing();
    await page.write(hello());
    await page.close();
    // The first change of the finished document is looked at once; later ones are not.
    page.doc.body.append(page.doc.createElement("i"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    page.doc.body.insertAdjacentHTML("beforeend", hello("Late"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page.registry.has(page.doc.querySelectorAll("ek-hello")[1])).toBe(false);
  });
});

describe.skipIf(!inBrowser)("the events a page binds", () => {
  it("imports the runtime for an event inside a host with a record, handing it the event and its path", async () => {
    const page = await parsing();
    await page.write(hello());
    page.doc.querySelector("p")!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(page.win.__woken).toEqual([{ type: "click", path: expect.any(Number) }]);
    // The path runs from the target up through the host.
    expect(page.win.__woken[0].path).toBeGreaterThanOrEqual(4);
  });

  it("wakes for a stale host as well, and not for an event outside every host", async () => {
    const page = await parsing();
    await page.write(`<ek-hello><p>Ada</p>${script({ v: 7 })}</ek-hello><b>x</b>`);
    page.doc.querySelector("b")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    page.doc.querySelector("p")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(page.win.__woken.map((w) => w.type)).toEqual(["click"]);
  });

  it("prevents the default of a submit bound with .prevent, before any code loads", async () => {
    const page = await parsing();
    await page.write(pin());
    const submit = new Event("submit", { bubbles: true, cancelable: true });
    page.doc.querySelector("form")!.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    page.doc.querySelector("button")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });

  it("reaches a host through a shadow root: the event's path crosses it", async () => {
    const page = await parsing();
    await page.write(card());
    const host = page.doc.querySelector("ek-card")!;
    host.shadowRoot!.querySelector("h3")!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(page.win.__woken).toHaveLength(1);
  });

  // The bootstrap is a string the build ships, so no coverage run measures it: this one page walks each of its branches,
  // against the text the writer ships (`bootstrap()` of the entry the page imports), and says which one at each step.
  it("every branch of the shipped bootstrap", async () => {
    const page = await parsing();
    const added = (page.win as unknown as { __woken: unknown[] }).__woken;
    // 1. a script whose text does not parse yet is kept (the catch of the parse), and taken once it does (the observer's retry).
    const whole = hello();
    const cut = whole.indexOf('"p":[') + 3;
    await page.write(whole.slice(0, cut));
    expect(page.doc.querySelectorAll('[type="application/earkeep+json"]')).toHaveLength(1);
    await page.write(whole.slice(cut));
    const host = page.doc.querySelector("ek-hello")!;
    expect(page.registry.get(host)).toMatchObject({ c: 0 });
    // 2. a signature that is not the tree's: the host is 0 (stale), and its parts resolve to nothing.
    await page.write(
      `<ek-link><a class="link" href="/docs">Docs</a>${script({ v: 7, c: 1, s: 1, p: [{ k: 1, a: [0], n: 0 }] })}</ek-link>`,
    );
    expect(page.registry.get(page.doc.querySelector("ek-link")!)).toBe(0);
    // 3. a host in a shadow root: its script is taken before its host's, whose path goes through the root (-1).
    await page.write(card());
    const shadowHost = page.doc.querySelector("ek-card")!;
    expect(page.registry.get(shadowHost)).toMatchObject({ c: 6, p: [{ x: shadowHost.shadowRoot!.children[2] }] });
    // 4. an event part that prevents the default is flagged on its node, and the default is prevented before any code loads.
    await page.write(pin());
    const form = page.doc.querySelector("form")!;
    const submit = new Event("submit", { bubbles: true, cancelable: true });
    form.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
    // 5. the event reached a sleeping host (a registered one on its path): the runtime is asked for, with the event and its path.
    await page.write("");
    expect(added.length).toBeGreaterThan(0);
    // 6. an event that reaches none (nothing on its path is registered) wakes nothing, and its default is left alone.
    const before = added.length;
    const plain = page.doc.createElement("p");
    page.doc.body.append(plain);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    plain.dispatchEvent(click);
    await page.write("");
    expect(added.length).toBe(before);
    expect(click.defaultPrevented).toBe(false);
    // 7. the observer is kept while the page parses and let go at the first change after it has (readyState).
    await page.close();
    const late = page.doc.createElement("ek-hello");
    late.innerHTML = `<p>x</p>${script({ v: 7, c: 0, s: 4111221743, p: [] })}`;
    page.doc.body.append(late);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.registry.has(late)).toBe(true);
    const later = page.doc.createElement("ek-hello");
    later.innerHTML = late.innerHTML;
    page.doc.body.append(later);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.registry.has(later)).toBe(false);
  });
});
