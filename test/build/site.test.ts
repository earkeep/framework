/** The landing page: its examples are highlighted at build time, its header matches the docs', and its agent prompt is complete. */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-expect-error a plain script with no types
import { highlight } from "../../site/highlight.js";

const site = fileURLToPath(new URL("../../site/", import.meta.url));
const page = readFileSync(site + "index.html", "utf8");

describe("the landing page's highlighter", () => {
  it("marks keywords, types, strings, comments and decorators, and escapes markup", () => {
    const html = highlight('@container<[], [A]>()\nexport class B extends C { x = "s"; } // note\nconst t = a < b;');
    expect(html).toContain('<span class="k">@container</span>');
    expect(html).toContain('<span class="k">export</span> <span class="k">class</span> <span class="t">B</span>');
    expect(html).toContain('<span class="s">"s"</span>');
    expect(html).toContain('<span class="c">// note</span>');
    expect(html).toContain("a &lt; b");
  });

  it("keeps the holes of a template string out of the string colour, nested templates included", () => {
    const html = highlight("html`<ul>${repeat(xs, (x) => html`<li>${x}</li>`)}</ul>`");
    expect(html).toContain("${repeat(xs, (x) =&gt;");
    expect(html).toContain('<span class="s">&lt;ul&gt;</span>');
    expect(html).toContain('<span class="s">&lt;li&gt;</span>');
    expect(html).not.toContain('<span class="s">${');
  });
});

describe("the landing page", () => {
  it("has a file for every example it names", () => {
    const names = [...page.matchAll(/data-example="(\w+)"/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThanOrEqual(6);
    const files = readdirSync(site + "examples");
    for (const name of names) expect(files, name).toContain(`${name}.txt`);
  });

  it("shares the docs' header links and stylesheet", () => {
    expect(page).toContain('href="../docs/chrome.css"');
    for (const href of ['href="docs/"', 'href="docs/reference.html"', 'href="https://github.com/earkeep/framework"']) {
      expect(page, href).toContain(href);
    }
    expect(readFileSync(fileURLToPath(new URL("../../docs/nav.js", import.meta.url)), "utf8")).toContain("site-header");
  });

  it("gives a prompt that installs the package and the shipped skills and starts the app", () => {
    const prompt = /<pre id="agent-prompt"[^>]*><code>([\s\S]*?)<\/code>/.exec(page)![1];
    for (const part of [
      "npm install @earkeep/framework",
      "node_modules/@earkeep/framework/skills/",
      "npx earkeep skill",
      "earkeep()",
      "npx vite",
    ]) {
      expect(prompt, part).toContain(part);
    }
  });
});
