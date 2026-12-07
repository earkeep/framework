// Checks the agent skills in skills/ against the docs they point at. `node docs/skills_check.ts` exits 1 and lists
// the problems when: a SKILL.md has no `name` equal to its folder or no `description`; a skill is over 200 lines or
// missing from the table in earkeep-framework/SKILL.md; a `page.html#anchor` it cites does not exist on that page; or
// a rule ID (TPL-12) it cites is not in the docs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const docs = root + "docs/";
const skills = root + "skills/";
const entry = "earkeep-framework";
const maxLines = 200;

/** The ids on a docs page: every `id="…"` attribute. */
const idsOf = (page: string) => new Set([...readFileSync(docs + page, "utf8").matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

export function checkSkills(): string[] {
  const problems: string[] = [];
  const pages = readdirSync(docs).filter((f) => f.endsWith(".html"));
  const ids = new Map(pages.map((p) => [p, idsOf(p)]));
  const rules = new Set([...ids.values()].flatMap((set) => [...set].filter((id) => /^[A-Z]+-\d+$/.test(id))));
  const families = new Set([...rules].map((id) => id.split("-")[0]));
  const folders = readdirSync(skills, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  if (!folders.includes(entry)) problems.push(`skills/${entry} is missing`);

  for (const folder of folders) {
    const file = `skills/${folder}/SKILL.md`;
    if (!existsSync(root + file)) {
      problems.push(`${file} is missing`);
      continue;
    }
    const text = readFileSync(root + file, "utf8");
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
    const name = /^name:\s*(\S+)\s*$/m.exec(front)?.[1];
    if (name !== folder) problems.push(`${file}: name is ${name ?? "missing"}, expected ${folder}`);
    if (!/^description:\s*\S/m.test(front)) problems.push(`${file}: no description`);
    if (text.split("\n").length > maxLines) problems.push(`${file}: over ${maxLines} lines; move depth to the docs`);
    if (folder !== entry && !readFileSync(`${skills}${entry}/SKILL.md`, "utf8").includes(`\`${folder}\``)) {
      problems.push(`${file}: not in the skills table of ${entry}/SKILL.md`);
    }

    for (const m of text.matchAll(/\b([a-z-]+\.html)(?:#([A-Za-z0-9_-]+))?(<)?/g)) {
      const [, page, anchor, open] = m;
      if (page === "page.html") continue; // the placeholder in usage lines
      if (!ids.has(page)) problems.push(`${file}: no docs page ${page}`);
      else if (anchor && !open && !ids.get(page)!.has(anchor)) problems.push(`${file}: ${page}#${anchor} does not exist`);
    }
    for (const m of text.matchAll(/\b([A-Z]+)-(\d+)\b/g)) {
      if (families.has(m[1]) && !rules.has(m[0])) problems.push(`${file}: rule ${m[0]} does not exist`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkSkills();
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log("skills match the docs");
}
