// Writes the spec index (docs/spec.html) from the rules on the docs' pages: every element with class="rule" and an
// id. `node docs/spec_index.ts` rewrites the index; `--check` exits 1 when it is out of date or an id is used twice.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ruleElements } from "./rule_elements.ts";

const dir = fileURLToPath(new URL(".", import.meta.url));
const pages = [
  "index.html",
  "first_element.html",
  "templates.html",
  "views.html",
  "reactivity.html",
  "services.html",
  "lifecycle.html",
  "composition.html",
  "gallery.html",
  "testing.html",
  "ssr.html",
  "tooling.html",
];
const families: Record<string, string> = {
  DOC: "These docs",
  BLD: "Build checks",
  EL: "Elements and props",
  TPL: "Templates",
  VW: "Views and ViewModels",
  RX: "Reactivity",
  DI: "Services and the container",
  LC: "Lifecycle",
  SL: "Slots and shadow DOM",
  GAL: "Gallery and stories",
  TST: "Testing",
  SSR: "Server-side rendering",
  HMR: "Hot module replacement",
};

// A rule written in both syntaxes keeps its two versions, which spec.html switches like every other page.
const text = (html: string) =>
  html
    .replace(/<a class="id"[^>]*>[^<]*<\/a>/, "")
    .replace(/<span class="(ts|jsx)">([\s\S]*?)<\/span>/g, "\uE000$1\uE001$2\uE002")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const escape = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\uE000(ts|jsx)\uE001/g, '<span class="$1">')
    .replace(/\uE002/g, "</span>");

interface Rule {
  id: string;
  page: string;
  text: string;
}
const rules: Rule[] = [];
const problems: string[] = [];
for (const page of pages) {
  const html = readFileSync(dir + page, "utf8");
  const found = ruleElements(html, page);
  problems.push(...found.problems);
  for (const { id, body } of found.rules) {
    const seen = rules.find((r) => r.id === id);
    if (seen) problems.push(`${id} is used on ${seen.page} and ${page}`);
    if (!families[id.split("-")[0]]) problems.push(`${id} on ${page} has no family in spec_index.ts`);
    rules.push({ id, page, text: text(body) });
  }
}

const order = (id: string) => [Object.keys(families).indexOf(id.split("-")[0]), Number(id.split("-")[1])];
rules.sort((a, b) => {
  const [fa, na] = order(a.id);
  const [fb, nb] = order(b.id);
  return fa - fb || na - nb;
});

let out = "\n";
for (const [family, title] of Object.entries(families)) {
  const list = rules.filter((r) => r.id.startsWith(`${family}-`));
  if (!list.length) continue;
  out += `<h2 id="${family}">${title} <code>${family}</code></h2>\n<table>\n  <tr><th>ID</th><th>Rule</th></tr>\n`;
  for (const r of list) out += `  <tr><td><a href="${r.page}#${r.id}"><code>${r.id}</code></a></td><td>${escape(r.text)}</td></tr>\n`;
  out += "</table>\n";
}

const specPath = dir + "spec.html";
const spec = readFileSync(specPath, "utf8");
const start = "<!-- spec:start -->";
const end = "<!-- spec:end -->";
const next = spec.slice(0, spec.indexOf(start) + start.length) + out + spec.slice(spec.indexOf(end));

if (process.argv.includes("--check")) {
  if (next !== spec) problems.push("spec.html is out of date: run node docs/spec_index.ts");
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
} else {
  if (problems.length) console.error(problems.join("\n"));
  writeFileSync(specPath, next);
  console.log(`${rules.length} rules indexed`);
}
