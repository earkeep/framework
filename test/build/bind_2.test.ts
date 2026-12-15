/** `bind`: lowered at build time to the property read, the listener and the write; BLD-8 to BLD-12. */
import { describe, it, expect, afterAll } from "vitest";
import { project, built, template, values, failing } from "./bind_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("a text field", () => {
  it("reads .value and writes on input, and at the end of a composition", async () => {
    const code = await built(project({ body: 'html`<input type="text" bind=${vm.draft}>`', vm: "draft: string;" }));
    expect(template(code)).toMatch(/\.value[\s\S]*@input[\s\S]*@compositionend[\s\S]*\], 1, \[\s*1,\s*0,\s*0\s*\]/);
    const v = values(code);
    expect(v).toContain('() => vm.draft ?? ""');
    expect(v).toContain("if (!__e.isComposing) vm.draft = __e.currentTarget.value;");
  });

  it("is the default type, and takes a textarea, search, url, tel, email and password too", async () => {
    const bodies = [
      "html`<input bind=${vm.draft}>`",
      "html`<textarea bind=${vm.draft}></textarea>`",
      ...["search", "url", "tel", "email", "password"].map((t) => 'html`<input type="' + t + '" bind=${vm.draft}>`'),
    ];
    for (const body of bodies) {
      expect(values(await built(project({ body, vm: "draft: string | null;" })))).toContain("isComposing");
    }
  });

  it("is the same in JSX", async () => {
    const code = await built(project({ jsx: true, body: '<input type="text" bind={vm.draft} />', vm: "draft: string;" }));
    expect(values(code)).toContain("vm.draft = __e.currentTarget.value");
    const area = await built(project({ jsx: true, body: "<textarea bind={vm.draft} />", vm: "draft: string;" }));
    expect(values(area)).toContain("isComposing");
  });

  it("runs before a listener of the element's own, which sees the model updated", async () => {
    const code = await built(project({ body: "html`<input bind=${vm.draft} @input=${vm.typed}>`", vm: "draft: string; typed(): void;" }));
    const parts = template(code);
    expect(parts.indexOf('"@input"')).toBeGreaterThan(0);
    expect(parts.indexOf('"@input"')).toBeLessThan(parts.lastIndexOf('"@input"'));
  });

  it("keeps the values after it in step", async () => {
    const code = await built(
      project({
        body: "html`<p class=${vm.cls}>${vm.title}<input bind=${vm.draft} data-x=${vm.cls}>${vm.title}</p>`",
        vm: "readonly cls: string; readonly title: string; draft: string;",
      }),
    );
    expect(values(code)).toMatch(/vm\.cls, \(\) => vm\.title, \(\) => vm\.draft \?\? "", .*, .*, \(\) => vm\.cls, \(\) => vm\.title/);
  });
});

describe("dates and times", () => {
  it("bind a string to .value", async () => {
    for (const type of ["date", "time", "month", "week", "datetime-local"]) {
      const code = await built(project({ body: 'html`<input type="' + type + '" bind=${vm.at}>`', vm: "at: string;" }));
      expect(template(code)).toContain('".value"');
      expect(values(code)).toContain("vm.at = __e.currentTarget.value");
    }
  });

  it("bind a Date to .valueAsDate, null when empty and the path allows it", async () => {
    const code = await built(project({ body: 'html`<input type="date" bind=${vm.day}>`', vm: "day: Date | null;" }));
    expect(template(code)).toContain('".valueAsDate"');
    expect(values(code)).toContain("if (__d) vm.day = __d; else vm.day = null;");
    const plain = await built(project({ body: 'html`<input type="month" bind=${vm.day}>`', vm: "day: Date;" }));
    expect(values(plain)).toContain("if (__d) vm.day = __d;");
    expect(values(plain)).not.toContain("= null");
  });
});

describe("a select", () => {
  it("binds .value on change", async () => {
    const code = await built(project({ body: "html`<select bind=${vm.mode}><option value=a>a</option></select>`", vm: "mode: string;" }));
    expect(template(code)).toMatch(/\.value[\s\S]*@change/);
    expect(values(code)).toContain("vm.mode = __e.currentTarget.value");
  });

  it("binds the chosen options of a select multiple to a string[]", async () => {
    const code = await built(project({ body: "html`<select multiple bind=${vm.tags}></select>`", vm: "tags: string[];" }));
    expect(template(code)).toContain('".selectedValues"');
    expect(values(code)).toContain("selectedOptions");
  });
});

describe("what bind is for (BLD-9)", () => {
  it("is refused on an element with no row", async () => {
    for (const markup of [
      '<input type="file" bind=${vm.draft}>',
      '<input type="color" bind=${vm.draft}>',
      "<dialog bind=${vm.draft}></dialog>",
      "<div bind=${vm.draft}></div>",
      "<div contenteditable bind=${vm.draft}></div>",
      "<input contenteditable=${vm.draft} bind=${vm.draft}>",
    ]) {
      await failing({ body: "html`" + markup + "`", vm: "draft: string;" }, /BLD-9/);
    }
  });

  it("is refused when the type or multiple is not written as text", async () => {
    await failing(
      { body: "html`<input type=${vm.kind} bind=${vm.draft}>`", vm: "readonly kind: string; draft: string;" },
      /type must be written as text[\s\S]*BLD-9/,
    );
    await failing(
      { body: "html`<select multiple=${vm.many} bind=${vm.draft}></select>`", vm: "readonly many: boolean; draft: string[];" },
      /multiple must be written as text[\s\S]*BLD-9/,
    );
  });

  it("is refused on a custom element with no value prop, no input event, or that is not the project's", async () => {
    await failing({ body: "html`<x-silent bind=${vm.draft}></x-silent>`", vm: "draft: string;" }, /no value prop[\s\S]*BLD-9/);
    await failing({ body: "html`<x-plain bind=${vm.draft}></x-plain>`", vm: "draft: string;" }, /no input event[\s\S]*BLD-9/);
    await failing(
      { body: "html`<x-elsewhere bind=${vm.draft}></x-elsewhere>`", vm: "draft: string;" },
      /not an element of the project[\s\S]*BLD-9/,
    );
  });

  it("is refused on a radio or a checkbox of a collection that has no value", async () => {
    await failing(
      { body: 'html`<input type="radio" bind=${vm.kind}>`', vm: "kind: string;" },
      /needs the value this radio stands for[\s\S]*BLD-9/,
    );
    await failing(
      { body: 'html`<input type="checkbox" bind=${vm.days}>`', vm: "days: string[];" },
      /needs the value it stands for[\s\S]*BLD-9/,
    );
  });
});
