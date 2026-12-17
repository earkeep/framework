/** The docs' rule blocks: folded to a one-line chip by default, opened by a button, by "expand all" and by a link to them. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";

const docs = fileURLToPath(new URL("../../docs/", import.meta.url));
const script = readFileSync(docs + "nav.js", "utf8");

function open(page: string, hash = "") {
  const window = new Window({ url: `http://docs.test/${page}${hash}` });
  window.document.write(readFileSync(docs + page, "utf8").replace(/<script[^>]*>[\s\S]*?<\/script>/g, ""));
  window.eval(script);
  return window;
}

type Doc = InstanceType<typeof Window>["document"];
const state = (document: Doc, id: string) => {
  const rule = document.getElementById(id)!;
  return {
    open: rule.getAttribute("data-open"),
    expanded: rule.querySelector(":scope > .rule-toggle")!.getAttribute("aria-expanded"),
    hidden: (rule.querySelector(":scope > .rule-body") as unknown as HTMLElement).hidden,
  };
};

describe("the docs' folded rules", () => {
  it("folds every rule behind a button that names its ID and controls its text", () => {
    const { document } = open("templates.html");
    const rules = [...document.querySelectorAll(".rule[id]")];
    expect(rules.length).toBeGreaterThan(20);
    for (const rule of rules) {
      const button = rule.querySelector(":scope > button.rule-toggle")!;
      expect(button.getAttribute("aria-expanded"), rule.id).toBe("false");
      expect(button.textContent, rule.id).toContain(rule.id);
      const body = document.getElementById(button.getAttribute("aria-controls")!)!;
      expect((body as unknown as HTMLElement).hidden, rule.id).toBe(true);
      expect(rule.querySelector(":scope > a.id")?.getAttribute("href"), rule.id).toBe(`#${rule.id}`);
      expect(body.textContent!.trim().length, rule.id).toBeGreaterThan(0);
    }
  });

  it("opens and closes one rule with its button", () => {
    const { document } = open("templates.html");
    const rule = document.querySelector(".rule[id]")!;
    const button = rule.querySelector(":scope > .rule-toggle") as unknown as HTMLElement;
    button.click();
    expect(state(document, rule.id)).toEqual({ open: "true", expanded: "true", hidden: false });
    button.click();
    expect(state(document, rule.id)).toEqual({ open: "false", expanded: "false", hidden: true });
  });

  it("opens every rule at once and folds them again, and labels the switch to match", () => {
    const { document } = open("templates.html");
    const all = document.querySelector(".rules-bar button") as unknown as HTMLElement;
    expect(all.textContent).toBe("Expand all");
    all.click();
    expect(document.querySelectorAll(".rule[data-open=false]").length).toBe(0);
    expect(all.textContent).toBe("Collapse all");
    all.click();
    expect(document.querySelectorAll(".rule[data-open=true]").length).toBe(0);
    expect(all.textContent).toBe("Expand all");
  });

  it("opens the rule a link with its ID points at, and only that one", () => {
    const { document } = open("templates.html", "#TPL-20");
    expect(state(document, "TPL-20")).toEqual({ open: "true", expanded: "true", hidden: false });
    expect(document.querySelectorAll(".rule[data-open=true]").length).toBe(1);
  });

  it("opens a rule when an in-page link to it is followed", () => {
    const { document } = open("templates.html");
    const links = [...document.querySelectorAll("main a[href^='#']:not(.id)")];
    const link = links.find((a) => document.getElementById(a.getAttribute("href")!.slice(1))?.classList.contains("rule"));
    expect(link, "a link to a rule on the page").toBeDefined();
    const id = link!.getAttribute("href")!.slice(1);
    expect(state(document, id).open).toBe("false");
    (link as unknown as HTMLElement).click();
    expect(state(document, id).open).toBe("true");
  });

  it("leaves pages without rules without the switch", () => {
    const { document } = open("spec.html");
    expect(document.querySelector(".rules-bar")).toBeNull();
  });
});
