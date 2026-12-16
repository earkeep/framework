/** `bind` on the server: only the read half is drawn, as the markup the browser starts from (the client keeps what it finds). */
import { describe, it, expect } from "vitest";
import { InjectEvent } from "@earkeep/framework/di";
import { createRenderer } from "../../../src/ssr/render.ts";
import { build, strip } from "./helpers.ts";
import { BoundForm, type BoundFormViewModel } from "../app/src/bound.ts";

const meta = Object.getOwnPropertySymbols(BoundForm).map((k) => (BoundForm as unknown as Record<symbol, { token?: string }>)[k]);
const token = meta.find((m) => m?.token)!.token!;
const page = '<!DOCTYPE html><html lang="en"><head></head><body><x-bound-form></x-bound-form></body></html>';

async function render(model: Partial<BoundFormViewModel>) {
  const vm: BoundFormViewModel = {
    text: "",
    area: "",
    amount: null,
    day: null,
    flag: false,
    days: [],
    kind: "",
    mode: "",
    options: ["a", "b"],
    tags: [],
    open: false,
    name: "",
    ...model,
  };
  const renderer = createRenderer({
    build,
    setup({ document }) {
      document.body!.addEventListener(InjectEvent.type, (e) => {
        const event = e as InjectEvent<BoundFormViewModel>;
        if (event.token !== token) return;
        event.answer(Promise.resolve(vm));
        event.stopPropagation();
      });
    },
  });
  const result = await renderer.render({ url: "https://app.test/", html: page });
  expect(result.errors).toEqual([]);
  return strip(result.html).replace(/\s+/g, " ");
}

describe("a bound view in a server render", () => {
  it("draws the value, checked, selected and open of each row as an attribute (TPL-30)", async () => {
    const html = await render({
      text: "a<b",
      area: "notes",
      amount: 3,
      day: new Date(Date.UTC(2026, 11, 15)),
      flag: true,
      days: ["mon"],
      kind: "daily",
      mode: "b",
      tags: ["y"],
      open: true,
    });
    expect(html).toContain('<input id="text" value="a<b">');
    expect(html).toContain('<textarea id="area">notes</textarea>');
    expect(html).toContain('<input id="amount" type="number" value="3">');
    expect(html).toContain('<input id="day" type="date" value="2026-12-15">');
    expect(html).toContain('<input id="flag" type="checkbox" checked>');
    expect(html).toContain('<input id="mon" type="checkbox" value="mon" checked>');
    expect(html).toContain('<input id="daily" type="radio" value="daily" checked>');
    expect(html).toContain('<option value="a">a</option><option value="b" selected>b</option>');
    expect(html).toContain('<option value="x">x</option><option selected>y</option>');
    expect(html).toContain('<details id="more" open></details>');
  });

  it("leaves the attributes out of an empty or unchecked one (TPL-30)", async () => {
    const html = await render({});
    expect(html).toContain('<input id="text">');
    expect(html).toContain('<textarea id="area"></textarea>');
    expect(html).toContain('<input id="amount" type="number">');
    expect(html).toContain('<input id="day" type="date">');
    expect(html).toContain('<input id="flag" type="checkbox">');
    expect(html).toContain('<option value="a">a</option><option value="b">b</option>');
    expect(html).toContain('<details id="more"></details>');
  });
});

describe("a bound view in a server render, by what the model holds", () => {
  it("draws a Date as its text in a date, time, month or week input (TPL-30)", async () => {
    const html = await render({ day: new Date(Date.UTC(2026, 11, 15, 7, 30)) });
    expect(html).toContain('<input id="day" type="date" value="2026-12-15">');
    expect(html).toContain('<input id="time" type="time" value="07:30">');
    expect(html).toContain('<input id="month" type="month" value="2026-12">');
    expect(html).toContain('<input id="week" type="week" value="2026-W51">');
  });

  it("draws the prop of an element of the project, which draws itself from it (TPL-30)", async () => {
    expect(await render({ name: "ann" })).toContain('<x-bind-field id="field"><input class="inner" value="ann"></x-bind-field>');
  });

  it("draws a number that is not finite as an empty number field (TPL-30)", async () => {
    for (const amount of [Infinity, -Infinity, NaN]) expect(await render({ amount })).toContain('<input id="amount" type="number">');
  });
});
