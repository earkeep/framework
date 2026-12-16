/** The pages the range examples are written as (what the client tests of `resume_ranges.test.ts` parse), each through the real templates. */
import { describe, it, expect } from "vitest";
import { defineTables } from "../../src/resume/wire.ts";
import { drawnFrom, initial, tags, templates } from "../app/tests/resume_range_templates.ts";
import { pages } from "../app/tests/resume_range_pages.ts";
import { body, define, resumed } from "./resume_fixtures.ts";

const tables = defineTables({ v: 7, tags });
for (const tag of tags) define(tag, () => templates[tag]({ ...initial(), ...drawnFrom[tag] }));

describe("the range examples (SSR-25)", () => {
  it.each(tags)("%s is drawn as the client test parses it", async (tag) => {
    const r = await resumed(`<${tag}></${tag}>`, { tables });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(body(r.html)).toBe(pages[tag]);
  });
});
