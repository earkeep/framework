/** The docs and the agent skills stay true: the spec index is current, and every skill matches the docs it cites. */
import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { checkSkills } from "../../docs/skills_check.ts";
import { ruleElements } from "../../docs/rule_elements.ts";
import { checkRuleTests } from "../../docs/rule_tests_check.ts";

describe("the docs", () => {
  it("has a current spec index and no rule ID used twice", () => {
    expect(() =>
      execFileSync("node", ["docs/spec_index.ts", "--check"], { cwd: fileURLToPath(new URL("../..", import.meta.url)), stdio: "pipe" }),
    ).not.toThrow();
  });

  it("is cited correctly by the skills", () => {
    expect(checkSkills()).toEqual([]);
  });

  it("has a test citing every rule, or an exemption with its reason", () => {
    expect(checkRuleTests()).toEqual([]);
  });
});

describe("the rule tests check", () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  /** A docs folder with rules EL-1, EL-2, EL-3 and a test folder holding the given files. */
  const fixture = (tests: Record<string, string>, exempt: Record<string, string> = {}, page?: string) => {
    const dir = mkdtempSync(tmpdir() + "/rule-tests-");
    dirs.push(dir);
    mkdirSync(dir + "/docs");
    mkdirSync(dir + "/test");
    const rule = (id: string) => `<p class="rule" id="${id}"><a class="id" href="#${id}">${id}</a>text</p>`;
    writeFileSync(dir + "/docs/page.html", page ?? `${rule("EL-1")}\n<li class="rule" id="EL-2">x</li>\n${rule("EL-3")}`);
    writeFileSync(dir + "/docs/notes.txt", "EL-9");
    for (const [name, text] of Object.entries(tests)) {
      mkdirSync(dir + "/test/" + name.split("/").slice(0, -1).join("/"), { recursive: true });
      writeFileSync(dir + "/test/" + name, text);
    }
    return checkRuleTests({ docs: dir + "/docs/", tests: dir + "/test/", exempt });
  };

  it("counts IDs in the titles of describe, it and test, however they are written", () => {
    expect(
      fixture({
        "a.test.ts": `
          describe("EL-1: a group", () => {});
          it.skip(\`EL-2 in a template \${1} text\`, () => {});
          test.skipIf(true)("x " + "EL-3", () => {});
          it.each([1])((("EL-3 %s")), () => {});
        `,
        "b.test.tsx": `describe.concurrent.each([1])("EL-1 %s", () => {});`,
      }),
    ).toEqual([]);
  });

  it("does not count IDs in comments, other strings, non-test calls or untitled tests", () => {
    expect(
      fixture({
        "a.test.ts": `
          // EL-1 in a comment
          const note = "EL-2 in a string";
          expect("EL-3").toBe(1);
          it(title, () => {});
          it(\`\${a}\`, () => {});
          it(() => {});
          it();
          other.it("EL-1", () => {});
        `,
        "node_modules/x.test.ts": `it("EL-1", () => {});`,
        "notes.ts": `it("EL-2", () => {});`,
      }),
    ).toEqual([
      "EL-1 has no test: cite it in a test title, or exempt it with a reason in rule_tests_exempt.json",
      "EL-2 has no test: cite it in a test title, or exempt it with a reason in rule_tests_exempt.json",
      "EL-3 has no test: cite it in a test title, or exempt it with a reason in rule_tests_exempt.json",
    ]);
  });

  it("counts a // rule: line in types/types.ts and nowhere else", () => {
    expect(
      fixture({
        "types/types.ts": "// rule: EL-1, EL-2\n  // rule: EL-3\n// EL-2 elsewhere\n",
        "other/types.ts": "// rule: EL-1\n",
      }),
    ).toEqual([]);
    expect(fixture({ "types/other.ts": "// rule: EL-1\n" })).toHaveLength(3);
  });

  it("fails on a cited ID that is no rule, but not on one that only looks like an ID", () => {
    expect(
      fixture({
        "a.test.ts": `
          it("EL-1 EL-2 EL-3 and EL-99 and UTF-16 and XEL-1 and EL-1x and EL-1-2", () => {});
          it("EL-98", () => {});
        `,
        "b.test.ts": `it("EL-99", () => {});`,
      }),
    ).toEqual([
      "EL-98 is cited in a.test.ts but is not a rule in the docs",
      "EL-99 is cited in a.test.ts, b.test.ts but is not a rule in the docs",
    ]);
  });

  it("reads a title as written: no joined parts, no inner chain calls, no placeholders, no ID with a longer number", () => {
    expect(
      fixture({
        "a.test.ts": `
          it("EL-" + n + "1", () => {});
          it.skipIf("EL-1 EL-2")("no ID here", () => {});
          it.todo("EL-3: later");
          describe.todo("EL-1", () => {});
          it("EL-2");
          it("EL-1.5 and EL-2-3", () => {});
        `,
      }),
    ).toHaveLength(3);
    expect(fixture({ "a.test.ts": `it("EL-1. EL-2, (EL-3)", () => {});` })).toEqual([]);
  });

  it("honors an exemption, and fails on a stale one", () => {
    expect(fixture({ "a.test.ts": `it("EL-1", () => {}); it("EL-2", () => {});` }, { "EL-3": "why" })).toEqual([]);
    expect(fixture({ "a.test.ts": `it("EL-1 EL-2 EL-3", () => {});` }, { "EL-3": "cited now", "EL-7": "gone" })).toEqual([
      "EL-3 is exempt in rule_tests_exempt.json but a test cites it now: remove the exemption",
      "EL-7 is exempt in rule_tests_exempt.json but is not a rule in the docs",
    ]);
  });

  it("finds a rule in a p, li or div, with more classes, either attribute order and either quote", () => {
    const page = `<p class="rule note" id="EL-1">a</p>\n<li id='EL-2' class='x rule'>b</li>\n<div class="rule" id="EL-3">c</div>\n<p class="ruled" id="XX">no</p>\n<p class="rule" id="EL-4">open`;
    expect(fixture({ "a.test.ts": `it("EL-1 EL-2 EL-3 EL-4", () => {});` }, {}, page)).toEqual([]);
  });

  it("reads a rule's body to its own closing tag, and takes no data- attribute or longer tag name for the class or id", () => {
    const page = `<div class="rule" id="EL-1">a <div>inner</div> tail</div>\n<p data-class="rule" id="EL-9">x</p>\n<p class="rule" data-id="EL-8" id="EL-2">y</p>\n<p-x class="rule" id="EL-7">z</p-x>\n<li class="rule" id="EL-3">open`;
    expect(ruleElements(page, "p.html")).toEqual({
      rules: [
        { id: "EL-1", body: "a <div>inner</div> tail" },
        { id: "EL-2", body: "y" },
        { id: "EL-3", body: "open" },
      ],
      problems: [],
    });
  });

  it("fails loudly on an element that has the class rule but no usable id", () => {
    const problems = fixture({}, {}, `<p class="rule">a</p>\n<li class="rule" id="intro">b</li>\n<p class="rule" id="EL-1">c</p>`);
    expect(problems.filter((p) => p.includes('with class "rule" has no id'))).toHaveLength(2);
    expect(problems).toContain("EL-1 has no test: cite it in a test title, or exempt it with a reason in rule_tests_exempt.json");
  });

  it("lists the rules without a test in family and number order", () => {
    expect(fixture({})).toEqual([
      "EL-1 has no test: cite it in a test title, or exempt it with a reason in rule_tests_exempt.json",
      "EL-2 has no test: cite it in a test title, or exempt it with a reason in rule_tests_exempt.json",
      "EL-3 has no test: cite it in a test title, or exempt it with a reason in rule_tests_exempt.json",
    ]);
  });
});
