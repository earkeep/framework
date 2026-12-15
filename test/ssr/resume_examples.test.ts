/**
 * The eleven examples of the resumable render, each as a real element drawn through the real templates, with the exact markup
 * and the exact script the server writes.
 *
 * The numbers are the real FNV-1a values (the doc's tables agree with them). Two differences from the doc's text, both of
 * the pretty-printing: the script is compact and follows the content with no newline, and a template's static attributes
 * come in the order the compiled template holds them (`class` before the bound `href`, which the planner removes and the
 * part sets afterwards). Example 8's `<style>` is written by the serializer with its `data-earkeep-style` attribute, and its
 * signature is of `style,h3,slot` (461981785): the doc's 460598515 is the hash of `style,h3`, which leaves the `<slot>` out.
 */
import { describe, it, expect } from "vitest";
import { fnv1a, wireProblem } from "../../src/resume/wire.ts";
import { checkResume } from "../../src/ssr/resume_check.ts";
import { body, resumed } from "./resume_fixtures.ts";

const script = (json: object) => `<script type="application/earkeep+json">${JSON.stringify(json)}</script>`;

/** The host scripts of a page: each is integers and one-character keys only (SSR-24). */
const scriptsOf = (html: string) =>
  [...html.matchAll(/<script type="application\/earkeep\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

async function page(markup: string, options?: Parameters<typeof resumed>[1]) {
  const result = await resumed(markup, options);
  expect(result.errors).toEqual([]);
  expect(result.warnings).toEqual([]);
  expect(result.html).not.toContain("<!--");
  for (const s of scriptsOf(result.html)) expect(wireProblem(s)).toBeNull();
  return body(result.html);
}

describe("the doc's examples (SSR-24)", () => {
  it("1. one text part", async () => {
    expect(await page("<ek-hello></ek-hello>")).toBe(
      `<ek-hello><p>Ada</p>${script({ v: 7, c: 0, s: 4111221743, p: [{ k: 0, a: [0], g: 0, f: 0 }] })}</ek-hello>`,
    );
  });

  it("2. an attribute part", async () => {
    expect(await page("<ek-link></ek-link>")).toBe(
      `<ek-link><a class="link" href="/docs">Docs</a>${script({ v: 7, c: 1, s: 3826002220, p: [{ k: 1, a: [0], n: 0 }] })}</ek-link>`,
    );
  });

  it("3. an event binding", async () => {
    expect(await page("<ek-pin></ek-pin>")).toBe(
      `<ek-pin><form><button>Pin</button></form>${script({
        v: 7,
        c: 2,
        s: 630434245,
        p: [
          { k: 3, a: [0], n: 3, e: 1 },
          { k: 3, a: [0, 0], n: 0 },
        ],
      })}</ek-pin>`,
    );
  });

  it("4. text beside static text", async () => {
    expect(await page("<ek-summary></ek-summary>")).toBe(
      `<ek-summary><h2>Hello Ada, you have 2 files</h2>${script({
        v: 7,
        c: 3,
        s: 2403021823,
        p: [
          { k: 0, a: [0], g: 0, f: 6, l: 3 },
          { k: 0, a: [0], g: 0, f: 20, l: 1 },
        ],
      })}</ek-summary>`,
    );
  });

  it("5. a conditional, open and closed", async () => {
    expect(await page("<ek-panel></ek-panel>")).toBe(
      `<ek-panel><section><div class="panel">Hi</div></section>${script({
        v: 7,
        c: 4,
        s: 10880555,
        p: [{ k: 5, a: [0], r: 0, m: 1, b: 0, q: [{ k: 0, a: [], g: 0, f: 0 }] }],
      })}</ek-panel>`,
    );
    expect(await page("<ek-panel closed></ek-panel>")).toBe(
      `<ek-panel closed><section></section>${script({ v: 7, c: 4, s: 4242345164, p: [{ k: 5, a: [0], r: 0, m: 0 }] })}</ek-panel>`,
    );
  });

  it("6. a repeat with keys, under two overlays", async () => {
    expect(await page("<ek-files-list></ek-files-list>", { overlaysOf: () => ["/", "/files"] })).toBe(
      `<ek-files-list><ul><li>notes.md</li><li>todo.md</li></ul>${script({
        v: 7,
        c: 5,
        s: 4210671330,
        o: [0, 1],
        p: [{ k: 4, a: [0], r: 0, m: 2, y: [4128222293, 218736696], q: [{ k: 0, a: [], g: 0, f: 0 }] }],
      })}</ek-files-list>`,
    );
    expect(fnv1a("notes.md")).toBe(4128222293);
    expect(fnv1a("todo.md")).toBe(218736696);
  });

  it("7. a nested host: the inner script comes first, and the list's path stops at the inner element", async () => {
    expect(await page("<ek-files-list nested></ek-files-list>")).toBe(
      `<ek-files-list nested><ul><li><ek-pin><button>Pin</button>${script({
        v: 7,
        c: 2,
        s: 1135768689,
        p: [{ k: 3, a: [0], n: 0 }],
      })}</ek-pin></li></ul>${script({ v: 7, c: 5, s: 625946559, p: [{ k: 2, a: [0, 0, 0], n: 2 }] })}</ek-files-list>`,
    );
  });

  it("8. a shadow-root host: the script is in the light DOM, -1 enters the shadow root, and the adopted style counts", async () => {
    expect(await page("<ek-card>Light text</ek-card>")).toBe(
      `<ek-card><template shadowrootmode="open"><style data-earkeep-style>h3{margin:0}</style><h3>Notes</h3><slot></slot></template>Light text${script(
        {
          v: 7,
          c: 6,
          s: 461981785,
          p: [{ k: 0, a: [-1, 1], g: 0, f: 0 }],
        },
      )}</ek-card>`,
    );
  });

  it("9. a table: the path counts the tbody the parser inserts", async () => {
    expect(await page("<ek-table></ek-table>")).toBe(
      `<ek-table><table><tbody><tr><td>7</td></tr></tbody></table>${script({
        v: 7,
        c: 7,
        s: 1377511017,
        p: [{ k: 0, a: [0, 0, 0, 0], g: 0, f: 0 }],
      })}</ek-table>`,
    );
  });

  it("10. two hosts with the same script and the shared state script after them, in the existing Snapshot format", async () => {
    const hello = (name: string, state: string) =>
      `<ek-hello${name === "Ada" ? "" : ` name="${name}"`} state><p>${name}</p>${script({ v: 7, c: 0, s: 4111221743, p: [{ k: 0, a: [0], g: 0, f: 0 }] })}</ek-hello>`;
    expect(await page('<ek-hello state></ek-hello><ek-hello name="Grace" state></ek-hello>')).toBe(
      `${hello("Ada", "")}${hello("Grace", "")}<script type="application/json" id="earkeep-state">{"/::Hello":{"name":"Grace"}}</script>`,
    );
  });

  it("11. an element injected before the host's script changes the signature, which the bootstrap compares", async () => {
    const result = await resumed("<ek-hello></ek-hello>");
    const injected = result.html.replace("<ek-hello><p>", '<ek-hello><div class="ext"></div><p>');
    expect(fnv1a("div,p")).toBe(4193089044);
    // The doc's own numbers: the script still holds the signature of `p`, so a recomputed `div,p` differs.
    expect(scriptsOf(injected)[0].s).toBe(4111221743);
    expect(checkResume(injected, [[{ path: [0], tag: "p" }]])).toEqual(["<ek-hello>: its signature is not the parsed tree's"]);
  });
});
