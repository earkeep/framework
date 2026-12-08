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
  it("writes a plain name as the attribute, the kebab case of a declared prop", () => {
    const declared = new Set(["someProp", "label"]);
    expect(bindingName("x-chip", "someProp", declared)).toBe("some-prop");
    expect(bindingName("x-chip", "label", declared)).toBe("label");
    expect(bindingName("input", "value", null)).toBe("value");
    expect(bindingName("div", "hidden", null)).toBe("hidden");
    expect(bindingName("div", "data-x", null)).toBe("data-x");
  });

  it("maps each namespace to its sigil, and refuses the others", () => {
    expect(bindingName("div", "prop:x", null)).toBe(".x");
    expect(bindingName("div", "bool:x", null)).toBe("?x");
    expect(bindingName("div", "on:my-event", null)).toBe("@my-event");
    expect(bindingName("div", "on:click", null)).toBe("@click");
    expect(bindingName("div", "document:keydown", null)).toBe("@document:keydown");
    expect(bindingName("div", "window:resize", null)).toBe("@window:resize");
    expect(() => bindingName("div", "foo:x", null)).toThrow(/none of on:/);
    expect(() => bindingName("div", "attr:x", null)).toThrow(/none of on:/);
  });

  it("refuses onClick and says the name to write", () => {
    expect(() => bindingName("button", "onPointerDown", null)).toThrow(/on:pointerdown=\{…\} \(the template's @pointerdown\)/);
    expect(() => bindingName("div", "document:onKeyDown", null)).toThrow(/document:keydown=\{…\} \(the template's @document:keydown\)/);
    expect(() => bindingName("div", "window:onResize", null)).toThrow(/window:resize/);
    expect(bindingName("div", "onclick", null)).toBe("onclick");
  });
});
