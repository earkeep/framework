/** The selectors a server render supports. */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/ssr/dom/selectors.ts";
import { CustomElementRegistry, Document, connectTree } from "../../src/ssr/dom/nodes.ts";
import { parseDocument } from "../../src/ssr/dom/html.ts";

const doc = new Document(new CustomElementRegistry());
parseDocument(
  `<main id="m" class="page wide" data-kind="list item" lang="en-GB">
     <ul><li class="a" title="first">1</li><li class="b">2</li></ul>
     <p><span>x</span></p>
   </main>`,
  doc,
);
connectTree(doc);
const names = (selector: string) => doc.querySelectorAll(selector).map((e) => e.localName + (e.className ? `.${e.className}` : ""));

describe("selectors", () => {
  it("match types, ids, classes and the universal selector", () => {
    expect(names("li")).toEqual(["li.a", "li.b"]);
    expect(names("LI")).toEqual(["li.a", "li.b"]);
    expect(names("#m")).toEqual(["main.page wide"]);
    expect(names(".wide.page")).toEqual(["main.page wide"]);
    expect(names("main *").length).toBe(5);
    expect(names("*.a")).toEqual(["li.a"]);
    expect(names("li.a, li.b, .a")).toEqual(["li.a", "li.b"]);
  });

  it("match attributes", () => {
    expect(names("[title]")).toEqual(["li.a"]);
    expect(names("[ title = first ]")).toEqual(["li.a"]);
    expect(names('[title="first"]')).toEqual(["li.a"]);
    expect(names("[title='first']")).toEqual(["li.a"]);
    expect(names('[data-kind~="item"]')).toEqual(["main.page wide"]);
    expect(names('[lang^="en"]')).toEqual(["main.page wide"]);
    expect(names('[lang$="GB"]')).toEqual(["main.page wide"]);
    expect(names('[lang*="n-G"]')).toEqual(["main.page wide"]);
    expect(names('[lang^=""], [lang$=""], [lang*=""]')).toEqual([]);
    expect(names("[nothing=x]")).toEqual([]);
  });

  it("match descendants, children and negations", () => {
    expect(names("main span")).toEqual(["span"]);
    expect(names("main > span")).toEqual([]);
    expect(names("p>span")).toEqual(["span"]);
    expect(names("ul > li:not(.a)")).toEqual(["li.b"]);
    expect(names("li:not( * )")).toEqual([]);
    expect(names("html main li")).toEqual(["li.a", "li.b"]);
    expect(names("section li")).toEqual([]);
    expect(names(".a\\:b")).toEqual([]);
  });

  it("refuse what they do not support", () => {
    for (const bad of [
      "",
      "li +",
      "a ~ b",
      "li:first-child",
      "[x",
      "[x=",
      '[x="y',
      "[x=y",
      ":not(a",
      "#",
      "a,",
      ">a",
      "a b >",
      "[x|=y]",
      "a.b(c)",
      "li:not(a b)",
    ])
      expect(() => compile(bad), bad).toThrow(/is not a selector the server render supports/);
  });

  it("are compiled once, and forgotten when there are many", () => {
    expect(compile("li")).toBe(compile("li"));
    for (let i = 0; i < 502; i++) compile(`.c${i}`);
    expect(compile(".c501")).toBe(compile(".c501"));
  });
});
