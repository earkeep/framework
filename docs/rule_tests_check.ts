// Checks that every rule in the docs has a test. `node docs/rule_tests_check.ts` exits 1 and lists the problems when: a
// rule (class="rule" id="XX-n" on a docs page) is cited by no test and has no reason in rule_tests_exempt.json; a test
// cites an ID that is not a rule; or an exemption is stale (the rule is cited now, or does not exist).
//
// A rule is cited when its ID is in the title of a describe, it or test call (also .skip, .only, .skipIf(…), .each(…))
// in a *.test.ts(x) file under test/, as a string, a template literal's text, or a concatenation of strings. In
// test/types/types.ts, which tsc runs and Vitest does not, it is cited by a `// rule: ID` comment line. IDs in other
// comments or strings do not count. Only IDs of a family the docs define count: UTF-16 or HTML-5 are not citations.
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { ruleElements } from "./rule_elements.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

export interface RuleTestsOptions {
  docs?: string;
  tests?: string;
  exempt?: Record<string, string>;
}

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === "node_modules") return [];
    return e.isDirectory() ? files(`${dir}${e.name}/`) : [`${dir}${e.name}`];
  });

const testNames = new Set(["describe", "it", "test"]);

/** The test function a call's callee ends in: it, it.skip, it.skipIf(x), it.each(table), describe.concurrent.each(…). */
const isTestCallee = (node: ts.Expression): boolean => {
  if (ts.isIdentifier(node)) return testNames.has(node.text);
  if (ts.isPropertyAccessExpression(node)) return node.name.text !== "todo" && isTestCallee(node.expression);
  if (ts.isCallExpression(node)) return isTestCallee(node.expression);
  return false;
};

/** The text of a title: strings, template text and `+` of those, a space for each part that is not text (never joined). */
const titleText = (node: ts.Expression): string => {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => " " + s.literal.text).join("");
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
    return titleText(node.left) + titleText(node.right);
  if (ts.isParenthesizedExpression(node)) return titleText(node.expression);
  return " ";
};

const titlesOf = (file: string): string[] => {
  const titles: string[] = [];
  const visit = (node: ts.Node) => {
    // Only the outermost call of a chain is the test: it.skipIf(cond)(title, fn) is not a test named cond. A test has a body.
    const inner = node.parent && ts.isCallExpression(node.parent) && node.parent.expression === node;
    if (ts.isCallExpression(node) && !inner && isTestCallee(node.expression) && node.arguments.length >= 2)
      titles.push(titleText(node.arguments[0]));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true));
  return titles;
};

const idsIn = (text: string) => [...text.matchAll(/(?<![\w-])([A-Z]+)-(\d+)(?!\w|[.-]\d)/g)].map((m) => m[0]);

function byId(a: string, b: string): number {
  const [fa, na] = a.split("-");
  const [fb, nb] = b.split("-");
  return fa.localeCompare(fb) || Number(na) - Number(nb);
}

export function checkRuleTests(options: RuleTestsOptions = {}): string[] {
  const docs = options.docs ?? root + "docs/";
  const tests = options.tests ?? root + "test/";
  const exempt = options.exempt ?? JSON.parse(readFileSync(root + "docs/rule_tests_exempt.json", "utf8"));
  const problems: string[] = [];

  const rules = new Set<string>();
  for (const page of readdirSync(docs).filter((f) => f.endsWith(".html"))) {
    const found = ruleElements(readFileSync(docs + page, "utf8"), page);
    problems.push(...found.problems);
    for (const { id } of found.rules) rules.add(id);
  }
  const families = new Set([...rules].map((id) => id.split("-")[0]));

  const cited = new Map<string, string[]>();
  const cite = (text: string, file: string) => {
    for (const id of idsIn(text)) {
      if (families.has(id.split("-")[0])) cited.set(id, [...(cited.get(id) ?? []), file]);
    }
  };
  for (const file of files(tests)) {
    const name = file.slice(tests.length);
    if (/\.test\.tsx?$/.test(file)) for (const title of titlesOf(file)) cite(title, name);
    else if (name === "types/types.ts") {
      for (const m of readFileSync(file, "utf8").matchAll(/^\s*\/\/\s*rule:(.*)$/gm)) cite(m[1], name);
    }
  }

  for (const id of [...rules].sort(byId)) {
    if (!cited.has(id) && !(id in exempt))
      problems.push(`${id} has no test: cite it in a test title, or exempt it with a reason in rule_tests_exempt.json`);
  }
  for (const [id, where] of [...cited].sort(([a], [b]) => byId(a, b))) {
    if (!rules.has(id)) problems.push(`${id} is cited in ${[...new Set(where)].join(", ")} but is not a rule in the docs`);
  }
  for (const id of Object.keys(exempt).sort(byId)) {
    if (!rules.has(id)) problems.push(`${id} is exempt in rule_tests_exempt.json but is not a rule in the docs`);
    else if (cited.has(id)) problems.push(`${id} is exempt in rule_tests_exempt.json but a test cites it now: remove the exemption`);
  }
  return problems;
}

if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = checkRuleTests();
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log("every rule has a test");
}
