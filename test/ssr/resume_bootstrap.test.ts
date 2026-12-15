/** The head bootstrap on the server's side (SSR-29 to SSR-31): its size, where the page carries it, and the hash a CSP needs. */
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { bootstrap } from "../../src/resume/bootstrap.ts";
import { bootstrapHash } from "../../src/ssr/csp.ts";
import { body, resumed } from "./resume_fixtures.ts";

/** What a build's runtime entry looks like: a hashed file under the assets folder. */
const ENTRY = "/assets/earkeep-runtime-AbCdEf12.js";

describe("the bootstrap", () => {
  it("is at most 1 KB minified (SSR-30)", () => {
    expect(new TextEncoder().encode(bootstrap(ENTRY)).length).toBeLessThanOrEqual(1024);
  });

  it("imports the entry it is given, written so that it cannot end its own script element", () => {
    expect(bootstrap(ENTRY)).toContain(`import("${ENTRY}")`);
    const hostile = bootstrap('/x"</script><script>alert(1)//.js');
    expect(hostile).not.toContain("</script>");
    expect(hostile).toContain("\\u003c/script>");
  });

  it("is the same text for the same entry, so a CSP hash holds for a build", () => {
    expect(bootstrap(ENTRY)).toBe(bootstrap(ENTRY));
    expect(bootstrap(ENTRY)).not.toBe(bootstrap("/other.js"));
  });
});

describe("a page rendered with an entry", () => {
  it("carries the bootstrap as the first child of its head, and hosts and body as before", async () => {
    const result = await resumed("<ek-hello></ek-hello>", { entry: ENTRY });
    expect(result.errors).toEqual([]);
    expect(result.html).toContain(`<head><script>${bootstrap(ENTRY)}</script>`);
    expect(body(result.html)).toBe(
      (await resumed("<ek-hello></ek-hello>")).html.replace(/^[\s\S]*<body>/, "").replace(/<\/body>[\s\S]*$/, ""),
    );
  });

  it("carries none without one", async () => {
    expect((await resumed("<ek-hello></ek-hello>")).html).not.toContain(ENTRY);
  });

  it("puts it before what the page already has in its head", async () => {
    const result = await resumed("<ek-hello></ek-hello>", { entry: ENTRY });
    expect(result.html.indexOf("<script>")).toBeLessThan(result.html.indexOf("<ek-hello"));
  });
});

describe("the CSP hash (SSR-31)", () => {
  it("is the sha256 of the script's text, as a script-src source expression", async () => {
    const expected = createHash("sha256").update(bootstrap(ENTRY)).digest("base64");
    expect(await bootstrapHash(ENTRY)).toBe(`'sha256-${expected}'`);
  });

  it("is of the text the page carries", async () => {
    const html = (await resumed("<ek-hello></ek-hello>", { entry: ENTRY })).html;
    const text = /<head><script>([\s\S]*?)<\/script>/.exec(html)![1];
    expect(await bootstrapHash(ENTRY)).toBe(`'sha256-${createHash("sha256").update(text).digest("base64")}'`);
  });
});
