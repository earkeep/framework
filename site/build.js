// Assembles the site served at the package's homepage: the landing page in site/ at the root and the docs' pages
// under /docs/, leaving out the checks and indexes that live beside the pages for the test suite. The landing page's
// examples are the files in site/examples/, highlighted here so the page needs no script to show them, and it shares
// docs/chrome.css (tokens, typography, header) with the docs. `npm run site:deploy` builds into dist-site/ and deploys
// that folder (cloudflare.config.ts).
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { highlight } from "./highlight.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist-site");
const served = /\.(html|css|js|svg|png|ico|txt)$/;
const notServed = new Set(["build.js", "highlight.js"]);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "docs"), { recursive: true });
for (const [from, to] of [
  ["site", out],
  ["docs", join(out, "docs")],
]) {
  for (const name of readdirSync(join(root, from))) {
    if (served.test(name) && !notServed.has(name)) cpSync(join(root, from, name), join(to, name));
  }
}

const page = join(out, "index.html");
const html = readFileSync(page, "utf8")
  .replace("../docs/chrome.css", "docs/chrome.css")
  .replace(/<code data-example="(\w+)"><\/code>/g, (_, name) => {
    const source = readFileSync(join(root, "site", "examples", `${name}.txt`), "utf8").trimEnd();
    return `<code>${highlight(source)}</code>`;
  });
writeFileSync(page, html);
console.log(`site: built ${out}`);
