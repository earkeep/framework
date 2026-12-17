/** The docs' syntax tabs: each example with both versions has its own tab strip, any of them switches all, and the choice is kept. */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";

const docs = fileURLToPath(new URL("../../docs/", import.meta.url));
const script = readFileSync(docs + "nav.js", "utf8");
const pages = readdirSync(docs).filter((f) => f.endsWith(".html") && f !== "spec.html");

function open(page: string, stored?: string, url = `http://docs.test/${page}`) {
  const window = new Window({ url });
  if (stored) window.localStorage.setItem("earkeep-syntax", stored);
  window.document.write(readFileSync(docs + page, "utf8").replace(/<script[^>]*>[\s\S]*?<\/script>/g, ""));
  window.eval(script);
  return window;
}

describe("the docs' syntax tabs", () => {
  it("puts a tablist on every example that has both syntaxes, and none in the menu", () => {
    let blocks = 0;
    for (const page of pages) {
      const { document } = open(page);
      expect(document.querySelector("nav .syntax-switch, nav [role=tab]"), page).toBeNull();
      for (const block of document.querySelectorAll(".syntax")) {
        blocks++;
        expect(block.querySelector(":scope > pre.ts") && block.querySelector(":scope > pre.jsx"), `${page}: both versions`).toBeTruthy();
        const tabs = block.querySelectorAll(":scope > [role=tablist] > [role=tab]");
        expect(tabs.length, page).toBe(2);
        expect(tabs[0].getAttribute("aria-selected")).toBe("true");
        expect(document.documentElement.dataset.syntax).toBe("ts");
      }
    }
    expect(blocks).toBeGreaterThan(20);
  });

  it("switches every example on the page at once, and keeps the choice for the next page", () => {
    const first = open("templates.html");
    const tabs = [...first.document.querySelectorAll("[role=tab][data-syntax=jsx]")] as unknown as HTMLElement[];
    expect(tabs.length).toBeGreaterThan(1);
    tabs[0].click();
    expect(first.document.documentElement.dataset.syntax).toBe("jsx");
    for (const tab of tabs) expect(tab.getAttribute("aria-selected")).toBe("true");
    for (const tab of first.document.querySelectorAll("[role=tab][data-syntax=ts]"))
      expect(tab.getAttribute("aria-selected")).toBe("false");
    expect(first.localStorage.getItem("earkeep-syntax")).toBe("jsx");

    const next = open("views.html", first.localStorage.getItem("earkeep-syntax") ?? undefined);
    expect(next.document.documentElement.dataset.syntax).toBe("jsx");
    expect(next.document.querySelector("[role=tab][data-syntax=jsx]")?.getAttribute("aria-selected")).toBe("true");
  });

  it("knows the page at the extensionless address the site serves it at", () => {
    // framework.earkeep.com redirects /docs/tooling.html to /docs/tooling, and /docs/ is the introduction.
    for (const [page, url] of [
      ["tooling.html", "http://docs.test/docs/tooling"],
      ["index.html", "http://docs.test/docs/"],
    ]) {
      const { document } = open(page, undefined, url);
      expect(document.querySelector("nav [aria-current=page]")?.getAttribute("href"), url).toBe(page);
      expect(document.querySelector("main .pager"), url).not.toBeNull();
    }
  });

  it("moves between the tabs with the arrow keys, and each tab labels its panel", () => {
    const { document, KeyboardEvent } = open("views.html");
    const block = document.querySelector(".syntax")!;
    const [ts, jsx] = [...block.querySelectorAll("[role=tab]")] as unknown as HTMLElement[];
    expect(ts.tabIndex).toBe(0);
    expect(jsx.tabIndex).toBe(-1);
    ts.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }) as unknown as Event);
    expect(document.documentElement.dataset.syntax).toBe("jsx");
    expect(jsx.getAttribute("aria-selected")).toBe("true");
    expect(jsx.tabIndex).toBe(0);
    jsx.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }) as unknown as Event);
    expect(document.documentElement.dataset.syntax).toBe("ts");
    for (const tab of [ts, jsx])
      expect(document.getElementById(tab.getAttribute("aria-controls")!)?.getAttribute("aria-labelledby")).toBe(tab.id);
  });

  it("writes every JSX example with the namespaced names a template string maps to", () => {
    let blocks = 0;
    for (const page of pages) {
      const source = readFileSync(docs + page, "utf8");
      for (const m of source.matchAll(/<pre class="jsx"><code>([\s\S]*?)<\/code><\/pre>/g)) {
        blocks++;
        const code = m[1]
          .replace(/<[^>]+>/g, "")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&amp;/g, "&");
        expect(code, page).not.toMatch(/\b(?:document:|window:)?on[A-Z]\w*=/);
        expect(code, page).not.toMatch(/\battr:/);
        expect(code, page).not.toMatch(/<(?:input|textarea)[^>]*\s(?:value|checked)=\{/);
        expect(code, page).not.toMatch(/\sdisabled=\{/);
      }
    }
    expect(blocks).toBeGreaterThan(20);
  });
});
