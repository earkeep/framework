/** Stylesheets and inline styles, kept as text. */
import { describe, it, expect } from "vitest";
import { CSSStyleDeclaration, CSSStyleSheet, splitRules } from "../../src/ssr/dom/css.ts";

describe("stylesheets", () => {
  it("split into top-level rules, past comments, strings and nesting", () => {
    expect(
      splitRules(
        `/* lead */ @import "a;b.css"; a { color: red; } @media (x) { b { c: d } } e { content: "}" } f { content: '\\'' } ; g { h: i }`,
      ),
    ).toEqual([
      `@import "a;b.css";`,
      "a { color: red; }",
      "@media (x) { b { c: d } }",
      'e { content: "}" }',
      "f { content: '\\'' }",
      "g { h: i }",
    ]);
    expect(splitRules("a { b: c } /* unclosed")).toEqual(["a { b: c }"]);
    expect(splitRules("trailing")).toEqual(["trailing"]);
    expect(splitRules("")).toEqual([]);
  });

  it("replace, insert and delete rules", async () => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("a {} b {}");
    expect(sheet.cssRules.map((r) => r.cssText)).toEqual(["a {}", "b {}"]);
    expect(await sheet.replace("c {}")).toBe(sheet);
    expect(sheet.insertRule(" d {} ")).toBe(0);
    expect(sheet.insertRule("e {}", 2)).toBe(2);
    sheet.deleteRule(1);
    expect(sheet.cssRules.map((r) => r.cssText)).toEqual(["d {}", "e {}"]);
  });
});

describe("inline styles", () => {
  function style(initial: string | null = null) {
    let text = initial;
    return {
      decl: new CSSStyleDeclaration(
        () => text,
        (t) => (text = t),
      ) as CSSStyleDeclaration & Record<string, string>,
      text: () => text,
    };
  }

  it("read and write declarations, by name or camelCase property", () => {
    const { decl, text } = style("Color: red; --Gap: 4px; broken; : x; empty:");
    expect([decl.getPropertyValue("color"), decl.getPropertyValue("--Gap"), decl.length]).toEqual(["red", "4px", 2]);
    decl.backgroundColor = "blue";
    expect(decl.backgroundColor).toBe("blue");
    decl.setProperty("--Gap", null);
    decl.setProperty("margin", "");
    decl.setProperty("padding", 0 as never);
    expect(text()).toBe("color: red; background-color: blue; padding: 0;");
    expect(decl.removeProperty("color")).toBe("red");
    expect(decl.removeProperty("nothing")).toBe("");
    expect(decl.cssText).toBe("background-color: blue; padding: 0;");
    decl.cssText = "a: b";
    expect(text()).toBe("a: b;");
    expect(style().decl.cssText).toBe("");
    decl["--size"] = "2px";
    expect([decl["--size"], decl.getPropertyValue("missing")]).toEqual(["2px", ""]);
    (decl as unknown as Record<symbol, unknown>)[Symbol.for("x")] = 1;
    expect((decl as unknown as Record<symbol, unknown>)[Symbol.for("x")]).toBe(1);
  });
});
