/**
 * Edge cases of the template scanner and renderer, driven through render() directly: hydration
 * mismatches of every kind, value types, compiled templates with thunks, and scanner states.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  html,
  css,
  unsafeHTML,
  unsafeSVG,
  repeat,
  render,
  unrender,
  compiled,
  htmlCompiled,
  planStrings,
  createRef,
} from "../../../src/template.ts";
import { scan, ScanError } from "../../../src/scan.ts";
import { reactive } from "../../../src/reactivity.ts";
import { flushRenders } from "../../../src/scheduler.ts";
import { NestedTemplates } from "../src/templates/nested_templates";
import { configureResume } from "../../../src/resume/client.ts";
import { defineTables, fnv1a, type PartScript } from "../../../src/resume/wire.ts";

const options = { host: null };
let warn: ReturnType<typeof vi.spyOn>;

function box(markup = "") {
  const el = document.createElement("div");
  el.innerHTML = markup;
  document.body.append(el);
  return el;
}
const tables = defineTables({ v: 1, tags: ["ek-edge", "div"] });
const text = (a: number[], f: number, l: number, g = 0): PartScript => ({ k: 0, a, g, f, l });

/**
 * A host as the writer sends it (SSR-26): the drawing's `markup` with no markers and, as its last child, the script that says
 * where its parts are. Rendering into it puts the markers where the script says and walks the drawing along them, as the
 * browser does for a resumed host.
 */
function resumed(markup: string, parts: PartScript[] = [], tag = "ek-edge") {
  configureResume({ tables });
  const el = document.createElement(tag);
  el.innerHTML = markup;
  const s = fnv1a([...el.querySelectorAll("*")].map((e) => e.localName).join());
  el.insertAdjacentHTML(
    "beforeend",
    `<script type="application/earkeep+json">${JSON.stringify({ v: 1, c: tables.tags.indexOf(tag), s, p: parts })}</script>`,
  );
  document.body.append(el);
  return el;
}
/** The rendered markup without the part markers. */
const shown = (el: Element) => el.innerHTML.replace(/<!--\[-->|<!--\]-->/g, "");
const warnings = () => warn.mock.calls.map((c: unknown[]) => String(c[0]));

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (globalThis as { __earkeepGallery?: boolean }).__earkeepGallery;
});
function quiet() {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
}

describe("scanning", () => {
  it("leaves raw text alone until its closing tag", () => {
    expect(scan(["<style>a < b {}</style><p>", "</p>"]).kinds).toEqual(["child"]);
    expect(scan(["<textarea>x</TEXTAREA><i>", "</i>"]).html).toContain("<i><!--[--><!--]--></i>");
  });

  it("handles empty and unquoted attribute values", () => {
    expect(scan(["<input a=>", ""]).kinds).toEqual(["child"]);
    const s = scan(["<a href=x", ">", "</a>"]);
    expect(s.names).toEqual(["href"]);
    expect(s.kinds).toEqual(["attr", "child"]);
  });

  it("takes a binding between attributes as a spread, each with a name of its own", () => {
    const s = scan(['<li class="a" ', " title=", " ", "></li>"]);
    expect(s.names).toEqual(["...", "title", "..."]);
    expect(s.kinds).toEqual(["attr", "attr", "attr"]);
    expect(s.html.replace(/\s+/g, " ")).toBe('<li class="a" ...0$ek$="__ek__" title$ek$=__ek__ ...2$ek$="__ek__"></li>');
  });

  it("ignores bindings inside comments", () => {
    expect(scan(["<!-- ", " --><p>", "</p>"]).kinds).toEqual(["ignored", "child"]);
  });

  it("rejects bindings inside raw text and in element position", () => {
    expect(() => scan(["<style>", "</style>"])).toThrow(ScanError);
    expect(() => scan(["<style>", "</style>"])).toThrow(/Bindings inside <style> are not supported/);
    expect(() => scan(["<div a", "></div>"])).toThrow(/Bindings in element position/);
    expect(() => scan(["<p", "></p>"])).toThrow(/Bindings in element position/);
  });
});

describe("helpers", () => {
  it("css rewrites viewport units to container units in the gallery", () => {
    (globalThis as { __earkeepGallery?: boolean }).__earkeepGallery = true;
    // happy-dom drops rules with container units, so check the text the sheet is given.
    const replace = vi.spyOn(CSSStyleSheet.prototype, "replaceSync");
    css`div { height: 100vh; width: 50dvw; }`;
    expect(replace).toHaveBeenCalledWith("div { height: 100cqh; width: 50cqw; }");
  });
});

describe("values", () => {
  it("skips values bound inside comments", () => {
    const el = box();
    render(html`<!-- ${"ignored"} --><p>${"shown"}</p>`, el, options);
    expect(el.querySelector("p")!.textContent).toBe("shown");
  });

  it("toggles a boolean attribute only when it changes", () => {
    const el = box();
    const t = (on: boolean) => html`<p ?hidden=${on}></p>`;
    render(t(true), el, options);
    const p = el.querySelector("p")!;
    const toggle = vi.spyOn(p, "toggleAttribute");
    render(t(true), el, options);
    expect(toggle).not.toHaveBeenCalled();
    render(t(false), el, options);
    expect(p.hasAttribute("hidden")).toBe(false);
  });

  it("calls handleEvent of a listener object", () => {
    const el = box();
    const seen: string[] = [];
    render(html`<button @click=${{ handleEvent: (e: Event) => seen.push(e.type) }}></button>`, el, options);
    el.querySelector("button")!.click();
    expect(seen).toEqual(["click"]);
  });

  it("keeps the same unsafeHTML and node, and replaces them otherwise", () => {
    const el = box();
    render(unsafeHTML("<i>a</i>"), el, options);
    const i = el.querySelector("i");
    render(unsafeHTML("<i>a</i>"), el, options);
    expect(el.querySelector("i")).toBe(i);
    const node = document.createElement("em");
    render(node, el, options);
    render(node, el, options);
    expect(shown(el)).toBe("<em></em>");
    render(document.createElement("b"), el, options);
    expect(shown(el)).toBe("<b></b>");
  });

  it("writes other objects as text, replacing what was there", () => {
    const el = box();
    render(html`<b>x</b>`, el, options);
    render({ toString: () => "an object" }, el, options);
    expect(shown(el)).toBe("an object");
  });
});

describe("compiled templates with thunks", () => {
  const s = planStrings(["<p class=", ">", "</p>"]);

  it("updates a thunk-bound attribute once for several changes, and drops thunks for plain values", async () => {
    const state = reactive({ cls: "a", text: "one" });
    const el = box();
    const lazy = compiled(s.html, s.parts, s.single, [1, 1]);
    render(htmlCompiled(lazy, [() => state.cls, () => state.text]), el, options);
    const p = el.querySelector("p")!;
    expect(p.className).toBe("a");
    state.cls = "b";
    state.cls = "c";
    await flushRenders();
    expect(p.className).toBe("c");

    // The same template with plain values: the parts stop following the thunks.
    const plain = compiled(s.html, s.parts, s.single);
    render(htmlCompiled(plain, ["d", "two"]), el, options);
    expect(el.querySelector("p")).toBe(p);
    state.cls = "e";
    state.text = "three";
    await flushRenders();
    expect(p.className).toBe("d");
    expect(p.textContent).toBe("two");
  });

  it("updates thunk-bound attributes with static text around one value or several values", async () => {
    const t = planStrings(['<p class="x ', ' y" title="', "-", '"></p>']);
    const state = reactive({ a: "A", b: "B", c: "C" });
    const el = box();
    render(htmlCompiled(compiled(t.html, t.parts, t.single, [1, 1, 1]), [() => state.a, () => state.b, () => state.c]), el, options);
    const p = el.querySelector("p")!;
    expect([p.className, p.title]).toEqual(["x A y", "B-C"]);
    state.a = "AA";
    await flushRenders();
    expect(p.className).toBe("x AA y");
    state.c = "CC";
    await flushRenders();
    expect(p.title).toBe("B-CC");
  });
});

describe("hydration mismatches in a resumed host (SSR-8, SSR-26)", () => {
  it("replaces markup where text was expected, naming the host", () => {
    quiet();
    const el = resumed("<b>x</b>");
    render("text", el, options);
    expect(shown(el)).toBe("text");
    expect(warnings()).toEqual(['Hydration mismatch in <ek-edge>: expected text "text", found <b>']);
  });

  it("names no host when the resumed host is a plain element, not a custom element", () => {
    quiet();
    const el = resumed("<b>x</b>", [], "div");
    render("text", el, options);
    expect(shown(el)).toBe("text");
    expect(warnings()).toEqual(['Hydration mismatch: expected text "text", found <b>']);
  });

  it("describes text and comment nodes found where nothing was expected", () => {
    quiet();
    render(null, resumed("hi"), options);
    render(null, resumed("<!--note-->"), options);
    expect(warnings()).toEqual([
      'Hydration mismatch in <ek-edge>: expected nothing, found text "hi"',
      'Hydration mismatch in <ek-edge>: expected nothing, found comment "note"',
    ]);
  });

  it("adds an empty text node for empty text with nothing rendered", () => {
    const el = resumed("");
    render("", el, options);
    render("later", el, options);
    expect(shown(el)).toBe("later");
  });

  it("adopts unsafeHTML that is what the server drew, and draws it again when it is not", () => {
    quiet();
    const el = resumed("<i>old</i>");
    const old = el.querySelector("i");
    render(unsafeHTML("<i>old</i>"), el, options);
    expect(el.querySelector("i")).toBe(old);
    expect(warnings()).toEqual([]);
    const other = resumed("<i>old</i>");
    render(unsafeHTML("<i>new</i>"), other, options);
    expect(shown(other)).toBe("<i>new</i>");
    expect(warnings()).toEqual(["Hydration mismatch in <ek-edge>: the unsafe markup is not what the server drew: <i>new</i>"]);
  });

  it("adopts unsafeSVG the same way: the markup is parsed inside an <svg>", () => {
    quiet();
    const el = resumed('<svg><circle r="1"></circle></svg>', [{ k: 7, a: [0], r: 0, m: 1 }]);
    const circle = el.querySelector("circle");
    render(html`<svg>${unsafeSVG('<circle r="1"></circle>')}</svg>`, el, options);
    expect(el.querySelector("circle")).toBe(circle);
    expect(warnings()).toEqual([]);
    const other = resumed("<svg><rect></rect></svg>", [{ k: 7, a: [0], r: 0, m: 1 }]);
    render(html`<svg>${unsafeSVG('<circle r="1"></circle>')}</svg>`, other, options);
    expect(other.querySelector("circle")).not.toBeNull();
    expect(other.querySelector("rect")).toBeNull();
    expect(warnings()).toHaveLength(1);
  });

  it("does not adopt a node: the app's own replaces the server's nodes", () => {
    const el = resumed("<i>old</i>");
    const mine = document.createElement("b");
    render(mine, el, options);
    expect(shown(el)).toBe("<b></b>");
    expect(el.firstElementChild).toBe(mine);
  });

  it("adopts a plain list, and rebuilds lists whose length differs", () => {
    quiet();
    const el = resumed("a b", [text([], 0, 1), text([], 2, 1)]);
    const a = el.firstChild;
    render(["a", "b"], el, options);
    expect(el.childNodes[2]).toBe(a);
    render(["a", "b", "c"], resumed("a", [text([], 0, 1)]), options);
    render(
      repeat(
        [1, 2],
        (n) => n,
        (n) => html`<i>${n}</i>`,
      ),
      resumed("<i>1</i>", [{ k: 5, a: [], r: 0, m: 1 }]),
      options,
    );
    render(["a"], resumed("<b>x</b>"), options);
    expect(warnings()).toEqual([
      "Hydration mismatch in <ek-edge>: expected 3 items, found 1",
      "Hydration mismatch in <ek-edge>: expected 2 items, found 1",
      "Hydration mismatch in <ek-edge>: unexpected <b> in a list",
    ]);
  });

  it("reports template markup that does not match", () => {
    quiet();
    const p = (x: string) => html`<p>a ${x}</p>`;
    render(p("v"), resumed("<p>a </p>"), options);
    render(p("v"), resumed("<p>a <b></b></p>"), options);
    const two = (x: string) => html`<p>${x}</p><span></span>`;
    render(two("v"), resumed("<p>v</p>", [text([0], 0, 1)]), options);
    render(html`hello <b>${"v"}</b>`, resumed("<i></i><b>v</b>", [text([1], 0, 1)]), options);
    render(html`<p>${"v"}</p>`, resumed("<div>v</div>", [text([0], 0, 1)]), options);
    render(html`<p>${"v"}</p>`, resumed("<p>v</p><span></span>", [text([0], 0, 1)]), options);
    expect(warnings()).toEqual([
      "Hydration mismatch in <ek-edge>: expected a marker, found nothing",
      "Hydration mismatch in <ek-edge>: expected a marker, found <b>",
      "Hydration mismatch in <ek-edge>: expected <span>, found nothing",
      'Hydration mismatch in <ek-edge>: expected text "hello ", found <i>',
      "Hydration mismatch in <ek-edge>: expected <p>, found <div>",
      "Hydration mismatch in <ek-edge>: unexpected <span>",
    ]);
  });

  it("reports a comment where a part's marker was expected, as markers that are not balanced (SSR-8)", () => {
    quiet();
    render(html`<p>a ${"v"}</p>`, resumed("<p>a <!--x--></p>"), options);
    expect(warnings()).toEqual(["Hydration mismatch in <ek-edge>: unbalanced markers"]);
  });

  it("skips a comment between the items of a repeat, and adopts the items on both sides of it (SSR-26)", () => {
    quiet();
    const el = resumed("<ul><i>x</i><!--between--><i>x</i></ul>", [
      {
        k: 4,
        a: [0],
        r: 0,
        m: 2,
        y: [fnv1a("1"), fnv1a("2")],
        i: [
          { k: 5, r: 0, m: 1 },
          { k: 5, r: 1, f: 1, m: 1 },
        ],
      },
    ]);
    const [one, two] = el.querySelectorAll("i");
    const items = repeat(
      [1, 2],
      (n) => n,
      () => html`<i>x</i>`,
    );
    render(html`<ul>${items}</ul>`, el, options);
    expect(warnings()).toEqual([]);
    expect(el.querySelectorAll("i")[0]).toBe(one);
    expect(el.querySelectorAll("i")[1]).toBe(two);
    expect(shown(el)).toBe("<ul><i>x</i><!--between--><i>x</i></ul>");
  });

  it("adopts a repeat that shares its parent with other nodes, whose range markers enclose the items' (SSR-26)", () => {
    quiet();
    const el = resumed("<h2>T</h2><i>x</i><i>x</i>", [{ k: 4, a: [], r: 1, m: 2, y: [fnv1a("1"), fnv1a("2")] }]);
    const [h, one, two] = [el.querySelector("h2"), ...el.querySelectorAll("i")];
    const items = repeat(
      [1, 2],
      (n) => n,
      () => html`<i>x</i>`,
    );
    render(html`<h2>T</h2>${items}`, el, options);
    expect(warnings()).toEqual([]);
    expect(el.querySelector("h2")).toBe(h);
    expect([...el.querySelectorAll("i")]).toEqual([one, two]);
  });

  it("fixes static text that differs, and adopts static comments", () => {
    quiet();
    const el = resumed("bye <b>v</b>", [text([0], 0, 1)]);
    const b = el.querySelector("b");
    render(html`hello <b>${"v"}</b>`, el, options);
    expect(shown(el)).toBe("hello <b>v</b>");
    expect(el.querySelector("b")).toBe(b);
    expect(warnings()).toEqual(['Hydration mismatch in <ek-edge>: expected text "hello ", found "bye "']);

    const withComment = resumed("<!-- note --><p>v</p>", [text([0], 0, 1)]);
    const para = withComment.querySelector("p");
    render(html`<!-- note --><p>${"v"}</p>`, withComment, options);
    expect(withComment.querySelector("p")).toBe(para);
  });

  it("rethrows errors that are not mismatches", () => {
    expect(() =>
      render(
        {
          toString: () => {
            throw new Error("bad value");
          },
        },
        resumed("x"),
        options,
      ),
    ).toThrow("bad value");
  });

  it("does not warn in production", () => {
    quiet();
    vi.stubEnv("PROD", true);
    render("text", resumed("<b>x</b>"), options);
    expect(warnings()).toEqual([]);
  });
});

describe("whitespace", () => {
  it("drops indentation between table rows (TPL-5)", () => {
    const el = box();
    render(
      html`<table>
      <tbody>
        <tr><td>${"a"}</td></tr>
      </tbody>
    </table>`,
      el,
      options,
    );
    expect([...el.querySelector("tbody")!.childNodes].map((n) => n.nodeName)).toEqual(["TR"]);
  });
});

describe("templates used directly as values of another (compiled)", () => {
  it("render, and update the inner template's values", async () => {
    const tag = (NestedTemplates as unknown as { tag: string }).tag;
    const el = document.createElement(tag) as HTMLElement & { label: string };
    el.label = "one";
    document.body.append(el);
    await flushRenders();
    expect(shown(el)).toBe("<p><i>\\u{zz}</i><b>one</b></p>");
    el.label = "two";
    await flushRenders();
    expect(el.querySelector("b")!.textContent).toBe("two");
    el.remove();
  });
});

describe("removing what was rendered", () => {
  it("does not fail when the part markers were already taken out of the DOM", () => {
    const el = box();
    render(html`<p>${"one"}</p><i>two</i>`, el, options);
    // Something else emptied the container, the root part's markers included.
    el.textContent = "";
    expect(() => unrender(el)).not.toThrow();
    expect(el.childNodes).toHaveLength(0);
    // Rendering again starts fresh.
    render(html`<p>${"three"}</p>`, el, options);
    expect(shown(el)).toBe("<p>three</p>");
  });
});

describe("refs in nested templates", () => {
  it("moves a ref inside a nested template to its new holder once the outer part is set", () => {
    const el = document.body.appendChild(document.createElement("div"));
    const first = createRef<HTMLElement>();
    const second = createRef<HTMLElement>();
    const view = (ref: typeof first) => html`<div>${html`<i ref=${ref}></i>`}</div>`;
    render(view(first), el, options);
    const i = el.querySelector("i");
    expect(first.value).toBe(i);
    render(view(second), el, options);
    expect([first.value, second.value]).toEqual([null, i]);
  });
});

describe("refs bound to a thunk", () => {
  it("moves the ref at once when its thunk re-runs on its own", async () => {
    const el = document.body.appendChild(document.createElement("div"));
    const first = createRef<HTMLElement>();
    const second = createRef<HTMLElement>();
    const state = reactive({ ref: first });
    const plan = planStrings(["<i ref=", "></i>"]);
    render(htmlCompiled(compiled(plan.html, plan.parts, plan.single, [1]), [() => state.ref]), el, options);
    const i = el.querySelector("i");
    expect(first.value).toBe(i);
    state.ref = second;
    await flushRenders();
    expect([first.value, second.value]).toEqual([null, i]);
  });
});

describe("scanning less common markup", () => {
  it("takes a < that starts no tag as text, also at the end of a string", () => {
    expect(scan(["<p>1 < 2 <", "</p>"]).kinds).toEqual(["child"]);
  });

  it("reads an attribute with space after its = and an unquoted value of several characters", () => {
    const s = scan(['<a href= "x" data-k=long title=', ">", "</a>"]);
    expect(s.kinds).toEqual(["attr", "child"]);
    expect(s.names[0]).toBe("title");
  });
});

describe("less common template values", () => {
  it("joins the values into a stylesheet's text", () => {
    const sheet = css`p { color: ${"red"}; }`;
    expect([...sheet.cssRules].map((r) => r.cssText).join("")).toContain("red");
  });

  it("draws null in an attribute as nothing, with one value or several", () => {
    const el = box();
    render(html`<p class="a ${null} b" title="${null}-${"x"}"></p>`, el, options);
    const p = el.querySelector("p")!;
    expect([p.className, p.title]).toEqual(["a  b", "-x"]);
  });

  it("listens once, however often an element and the document are drawn with their handlers", () => {
    const el = box();
    const seen: string[] = [];
    const view = () => html`<input @input=${() => seen.push("input")} @document:keydown=${() => seen.push("key")} />`;
    render(view(), el, options);
    render(view(), el, options);
    el.querySelector("input")!.dispatchEvent(new Event("input"));
    document.dispatchEvent(new KeyboardEvent("keydown"));
    expect(seen).toEqual(["input", "key"]);
    unrender(el);
  });

  it("follows the thunks of an attribute that mixes them with plain values", async () => {
    const state = reactive({ a: "A" });
    const el = box();
    const plan = planStrings(['<p class="', " ", '"></p>']);
    render(htmlCompiled(compiled(plan.html, plan.parts, plan.single, [1, 0]), [() => state.a, "plain"]), el, options);
    const p = el.querySelector("p")!;
    expect(p.className).toBe("A plain");
    state.a = "B";
    await flushRenders();
    expect(p.className).toBe("B plain");
  });

  it("checks in development a plan whose path leads past the tree", () => {
    const deep = compiled("<p></p>", [[0, 0, [0, 3], "class", ["", ""]]], 1);
    expect(() => render(htmlCompiled(deep, ["x"]), box(), options)).toThrow(/is not on an element/);
  });
});

describe("hydrating less common markup in a resumed host", () => {
  it("says nothing was found where text was expected", () => {
    quiet();
    render("text", resumed(""), options);
    expect(warnings()).toEqual(['Hydration mismatch in <ek-edge>: expected text "text", found nothing']);
  });
});

describe("hydrating a part bounded by its element in a resumed host", () => {
  it("reports a mismatch on the element, and draws the part afresh", () => {
    quiet();
    const el = resumed("<p>not a list</p>", [text([0], 0, 10)]);
    render(html`<p>${["a", "b"]}</p>`, el, options);
    expect(el.querySelector("p")!.textContent).toBe("ab");
    expect(warnings()[0]).toMatch(/Hydration mismatch in <ek-edge>: unexpected text "not a list" in a list/);
  });
});

describe("choices on an element without options", () => {
  it("sets selectedValues as a property, as the server renderer's select has no options to mark", () => {
    const el = box();
    render(html`<div .selectedValues=${["a", "b"]}></div>`, el, options);
    expect((el.firstElementChild as unknown as { selectedValues: string[] }).selectedValues).toEqual(["a", "b"]);
  });
});
