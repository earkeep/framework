/** What a JSX attribute becomes, and how JSX text reads: the table the plugin and the JSX runtime share. */
import { describe, it, expect } from "vitest";
import { bindingName, jsxText } from "../../src/jsx_names.ts";

describe("jsxText", () => {
  it("trims lines, drops empty ones and joins the rest with a space, as JSX does", () => {
    expect(jsxText("\n    first line\n\t  second line  \n\n   third\n  ")).toBe("first line second line third");
    expect(jsxText("  kept on one line  ")).toBe("  kept on one line  ");
    expect(jsxText("\n   \n")).toBe("");
  });
});

describe("bindingName", () => {
  it("names an event, a declared prop, a live property, a boolean attribute or an attribute", () => {
    const declared = new Set(["someProp"]);
    expect(bindingName("button", "onPointerDown", null)).toBe("@pointerdown");
    expect(bindingName("x-chip", "someProp", declared)).toBe(".someProp");
    expect(bindingName("input", "value", null)).toBe(".value");
    expect(bindingName("div", "value", null)).toBe("value");
    expect(bindingName("div", "hidden", null)).toBe("?hidden");
    expect(bindingName("div", "data-x", null)).toBe("data-x");
  });

  it("says what a namespace chooses, and refuses the others", () => {
    expect(bindingName("div", "prop:x", null)).toBe(".x");
    expect(bindingName("div", "attr:hidden", null)).toBe("hidden");
    expect(bindingName("div", "bool:x", null)).toBe("?x");
    expect(bindingName("div", "on:my-event", null)).toBe("@my-event");
    expect(bindingName("div", "document:onKeyDown", null)).toBe("@document:keydown");
    expect(bindingName("div", "window:onResize", null)).toBe("@window:resize");
    expect(() => bindingName("div", "window:resize", null)).toThrow(/none of prop:/);
    expect(() => bindingName("div", "foo:x", null)).toThrow(/none of prop:/);
  });
});
