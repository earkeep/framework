// The rules on a docs page: every p, li or div whose class list holds `rule`, with its `id` and the HTML inside it. Shared
// by spec_index.ts and rule_tests_check.ts so they agree. An element that has the class but no id of the form XX-n is a
// problem, not a silently missing rule.
export interface RuleElement {
  id: string;
  body: string;
}

/** Where the element opened before `from` closes: its own kind inside it is counted, so `</div>` of a nested div is not its end. */
function closing(html: string, tag: string, from: number): number {
  let depth = 1;
  for (const m of html.slice(from).matchAll(new RegExp(`<(/?)${tag}(?=[\\s>])`, "g"))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return from + m.index;
  }
  return html.length;
}

export function ruleElements(html: string, page: string): { rules: RuleElement[]; problems: string[] } {
  const rules: RuleElement[] = [];
  const problems: string[] = [];
  for (const m of html.matchAll(/<(p|li|div)(?=[\s>])([^>]*)>/g)) {
    const [open, tag, attrs] = m;
    const classes = /(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attrs);
    if (!(classes?.[1] ?? classes?.[2] ?? "").split(/\s+/).includes("rule")) continue;
    const id = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attrs);
    const value = id?.[1] ?? id?.[2] ?? "";
    if (!/^[A-Z]+-\d+$/.test(value)) {
      problems.push(`${page}: <${tag}> with class "rule" has no id of the form XX-n (${open.slice(0, 60)})`);
      continue;
    }
    const start = m.index + open.length;
    rules.push({ id: value, body: html.slice(start, closing(html, tag, start)) });
  }
  return { rules, problems };
}
