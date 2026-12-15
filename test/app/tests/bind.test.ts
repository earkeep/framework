/**
 * `bind` at run time: each row of the table reads its model into the element and writes the user's change back, and the
 * view follows, in happy-dom and in Chrome.
 */
import { describe, it, expect, vi } from "vitest";
import { mock } from "@earkeep/framework/testing";
import { flush, provide } from "@earkeep/framework";
import { BindHost, type BindHostViewModel } from "../src/templates/bind_host";
import { render, settle } from "./helpers";

function drawn(over: Partial<BindHostViewModel> = {}) {
  const vm = mock<BindHostViewModel>({
    text: "",
    area: "",
    amount: null,
    level: 5,
    day: null,
    clock: "",
    flag: false,
    days: [],
    picks: new Set<string>(),
    kind: "",
    mode: "b",
    options: ["a", "b", "c"],
    tags: [],
    open: false,
    name: "",
    nick: "",
    wrapped: "",
    typed: vi.fn(),
    ...over,
  });
  const el = render(BindHost, vm);
  const $ = <T extends HTMLElement>(id: string) => el.querySelector<T>(`#${id}`) as T;
  /** What the user does: change the control and tell the page. */
  const type = (control: HTMLElement, type: string) => control.dispatchEvent(new Event(type, { bubbles: true }));
  return { vm, el, $, type };
}

describe("a text field", () => {
  it("shows the model, and the model follows what is typed (TPL-28)", async () => {
    const { vm, $, type } = drawn({ text: "hello" });
    await settle();
    expect($<HTMLInputElement>("text").value).toBe("hello");
    $<HTMLInputElement>("text").value = "typed";
    type($("text"), "input");
    expect(vm.text).toBe("typed");
    vm.text = "set";
    await settle();
    expect($<HTMLInputElement>("text").value).toBe("set");
  });

  it("runs the generated listener before the element's own, which sees the model updated", async () => {
    const seen: string[] = [];
    const { vm, $, type } = drawn({ typed: () => seen.push(vm.text) });
    await settle();
    $<HTMLInputElement>("text").value = "now";
    type($("text"), "input");
    expect(seen).toEqual(["now"]);
  });

  it("does not write while a composition is going on, and writes when it ends", async () => {
    const { vm, $ } = drawn();
    await settle();
    const field = $<HTMLInputElement>("text");
    field.value = "か";
    field.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    expect(vm.text).toBe("");
    field.dispatchEvent(new Event("compositionend"));
    expect(vm.text).toBe("か");
  });

  it("is a textarea too", async () => {
    const { vm, $, type } = drawn({ area: "x" });
    await settle();
    expect($<HTMLTextAreaElement>("area").value).toBe("x");
    $<HTMLTextAreaElement>("area").value = "y";
    type($("area"), "input");
    expect(vm.area).toBe("y");
  });
});

describe("numbers, dates and times", () => {
  it("writes a number, and null when the field is emptied", async () => {
    const { vm, $, type } = drawn({ amount: 3 });
    await settle();
    expect($<HTMLInputElement>("amount").value).toBe("3");
    $<HTMLInputElement>("amount").value = "7.5";
    type($("amount"), "input");
    expect(vm.amount).toBe(7.5);
    $<HTMLInputElement>("amount").value = "";
    type($("amount"), "input");
    expect(vm.amount).toBeNull();
    vm.amount = null;
    await settle();
    expect($<HTMLInputElement>("amount").value).toBe("");
  });

  it("does not write an empty field to a number that cannot be null", async () => {
    const { vm, $, type } = drawn({ level: 4 });
    await settle();
    expect($<HTMLInputElement>("level").value).toBe("4");
    $<HTMLInputElement>("level").value = "9";
    type($("level"), "input");
    expect(vm.level).toBe(9);
  });

  it("reads and writes a Date", async () => {
    const { vm, $, type } = drawn({ day: new Date(Date.UTC(2026, 11, 15)) });
    await settle();
    expect($<HTMLInputElement>("day").value).toBe("2026-12-15");
    $<HTMLInputElement>("day").value = "2027-01-02";
    type($("day"), "input");
    expect(vm.day?.toISOString().slice(0, 10)).toBe("2027-01-02");
    $<HTMLInputElement>("day").value = "";
    type($("day"), "input");
    expect(vm.day).toBeNull();
  });

  it("reads and writes a time as text", async () => {
    const { vm, $, type } = drawn({ clock: "08:30" });
    await settle();
    expect($<HTMLInputElement>("clock").value).toBe("08:30");
    $<HTMLInputElement>("clock").value = "09:45";
    type($("clock"), "input");
    expect(vm.clock).toBe("09:45");
  });
});

describe("checkboxes and radios", () => {
  it("binds a boolean", async () => {
    const { vm, $, type } = drawn({ flag: true });
    await settle();
    expect($<HTMLInputElement>("flag").checked).toBe(true);
    $<HTMLInputElement>("flag").checked = false;
    type($("flag"), "change");
    expect(vm.flag).toBe(false);
  });

  it("binds membership in a string[]", async () => {
    const { vm, $, type } = drawn({ days: ["mon"] });
    await settle();
    expect($<HTMLInputElement>("mon").checked).toBe(true);
    expect($<HTMLInputElement>("tue").checked).toBe(false);
    $<HTMLInputElement>("tue").checked = true;
    type($("tue"), "change");
    expect(vm.days).toEqual(["mon", "tue"]);
    // Already there: not added twice.
    $<HTMLInputElement>("tue").checked = true;
    type($("tue"), "change");
    expect(vm.days).toEqual(["mon", "tue"]);
    $<HTMLInputElement>("mon").checked = false;
    type($("mon"), "change");
    expect(vm.days).toEqual(["tue"]);
  });

  it("binds membership in a Set<string>", async () => {
    const { vm, $, type } = drawn();
    await settle();
    $<HTMLInputElement>("a").checked = true;
    type($("a"), "change");
    expect([...vm.picks]).toEqual(["a"]);
    $<HTMLInputElement>("a").checked = false;
    type($("a"), "change");
    expect([...vm.picks]).toEqual([]);
    vm.picks = new Set(["a"]);
    await settle();
    expect($<HTMLInputElement>("a").checked).toBe(true);
  });

  it("binds a group of radios with no name: the path is the group", async () => {
    const { vm, $, type } = drawn({ kind: "daily" });
    await settle();
    expect($<HTMLInputElement>("daily").checked).toBe(true);
    expect($<HTMLInputElement>("weekly").checked).toBe(false);
    $<HTMLInputElement>("weekly").checked = true;
    type($("weekly"), "change");
    expect(vm.kind).toBe("weekly");
    await settle();
    expect($<HTMLInputElement>("daily").checked).toBe(false);
    // A radio that became unchecked writes nothing.
    $<HTMLInputElement>("daily").checked = false;
    type($("daily"), "change");
    expect(vm.kind).toBe("weekly");
  });
});

/** happy-dom keeps one option selected in a select multiple. */
const inBrowser = !navigator.userAgent.includes("HappyDOM");

describe("selects", () => {
  it("applies the value once the options exist, and writes the chosen one", async () => {
    const { vm, $, type } = drawn();
    await settle();
    expect($<HTMLSelectElement>("mode").value).toBe("b");
    $<HTMLSelectElement>("mode").value = "c";
    type($("mode"), "change");
    expect(vm.mode).toBe("c");
  });

  it("applies the value again when the options arrive after it (TPL-30)", async () => {
    const { vm, $ } = drawn({ options: [], mode: "c" });
    await settle();
    (vm as { options: readonly string[] }).options = ["a", "b", "c"];
    vm.mode = "b";
    await settle();
    expect($<HTMLSelectElement>("mode").value).toBe("b");
  });

  it.skipIf(!inBrowser)("binds the chosen options of a select multiple (TPL-30)", async () => {
    const { vm, $, type } = drawn({ tags: ["y"] });
    await settle();
    const chosen = () => [...$<HTMLSelectElement>("tags").selectedOptions].map((o) => o.value);
    expect(chosen()).toEqual(["y"]);
    $<HTMLSelectElement>("tags").options[2].selected = true;
    type($("tags"), "change");
    expect(vm.tags).toEqual(["y", "z"]);
    vm.tags = ["x"];
    await settle();
    expect(chosen()).toEqual(["x"]);
  });
});

describe("details and a custom element", () => {
  it("binds open, and writes when the element toggles", async () => {
    const { vm, $ } = drawn({ open: true });
    await settle();
    expect($<HTMLDetailsElement>("more").open).toBe(true);
    $<HTMLDetailsElement>("more").open = false;
    $("more").dispatchEvent(new Event("toggle"));
    expect(vm.open).toBe(false);
  });

  it("binds the value prop and the input event of an element, by its detail (TPL-29)", async () => {
    const { vm, $, el } = drawn({ name: "ann" });
    await settle();
    expect(($<HTMLElement>("field") as unknown as { value: string }).value).toBe("ann");
    const inner = el.querySelector<HTMLInputElement>("#field .inner")!;
    inner.value = "bob";
    inner.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    expect(vm.name).toBe("bob");
    // An input of something inside the element, which reaches it, is none of its value.
    inner.dispatchEvent(new CustomEvent("input", { bubbles: true, detail: "ignored" }));
    expect(vm.name).toBe("bob");
  });
});

describe("a select whose options arrive later", () => {
  it("keeps the choice the model holds when the options fill in (TPL-30)", async () => {
    const { vm, $ } = drawn({ options: [], mode: "c" });
    await settle();
    (vm as { options: readonly string[] }).options = ["a", "b", "c"];
    await settle();
    expect($<HTMLSelectElement>("mode").value).toBe("c");
    (vm as { options: readonly string[] }).options = ["c", "d"];
    await settle();
    expect($<HTMLSelectElement>("mode").value).toBe("c");
  });

  it.skipIf(!inBrowser)("keeps the choices of a select multiple when the options fill in", async () => {
    const { vm, $ } = drawn({ options: [], tags: ["b", "c"] });
    await settle();
    (vm as { options: readonly string[] }).options = ["a", "b", "c"];
    await settle();
    expect([...$<HTMLSelectElement>("late").selectedOptions].map((o) => o.value)).toEqual(["b", "c"]);
  });
});

describe("an element with a shadow root", () => {
  it("takes only the input event the element sends, not the native one that crosses its boundary (TPL-29)", async () => {
    const { vm, $ } = drawn({ nick: "ann" });
    await settle();
    const host = $<HTMLElement>("shadow");
    const inner = host.shadowRoot!.querySelector<HTMLInputElement>(".inner")!;
    expect(inner.value).toBe("ann");
    inner.value = "bob";
    inner.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
    expect(vm.nick).toBe("ann");
    inner.dispatchEvent(new Event("change"));
    expect(vm.nick).toBe("bob");
  });
});

describe("an element with a shadow root that holds an element of the project", () => {
  it("does not take the inner element's input, which crosses the boundary retargeted to the host", async () => {
    const { vm, $ } = drawn({ wrapped: "ann" });
    await settle();
    const wrap = $<HTMLElement>("wrap");
    const inner = wrap.shadowRoot!.querySelector("x-bind-field .inner") as HTMLInputElement;
    expect(inner.value).toBe("ann");
    inner.value = "bob";
    inner.dispatchEvent(new Event("input", { bubbles: true }));
    expect(vm.wrapped).toBe("ann");
    wrap.dispatchEvent(new CustomEvent("input", { detail: "cy" }));
    expect(vm.wrapped).toBe("cy");
  });
});

describe("a field the visitor typed in before hydration", () => {
  it("shows the model's value once the page hydrates, not what was typed (TPL-30)", async () => {
    // The server's page: the view drawn while the document is marked as a server render.
    document.documentElement.setAttribute("data-earkeep-render", "server");
    const served = drawn({ text: "model" });
    await settle();
    const markup = served.el.innerHTML;
    served.el.parentElement!.remove();
    document.documentElement.removeAttribute("data-earkeep-render");

    // The browser starts from that markup; the visitor types before the view element connects.
    const host = document.createElement("div");
    document.body.append(host);
    provide(host, BindHost, served.vm);
    const el = document.createElement("x-bind-host");
    el.innerHTML = markup;
    // The server's markup holds the model's value as the attribute (its DOM writes it, this one does not).
    const field = el.querySelector<HTMLInputElement>("#text")!;
    field.setAttribute("value", "model");
    field.value = "typed too early";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    host.append(el);
    await settle();
    // Adopted, not drawn again from a mismatch: the same node, now showing the model.
    expect(el.querySelector<HTMLInputElement>("#text")).toBe(field);
    expect(field.value).toBe("model");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("a number that is not finite", () => {
  it("is an empty field, not an error", async () => {
    const { vm, $ } = drawn({ amount: 4 });
    await settle();
    expect($<HTMLInputElement>("amount").value).toBe("4");
    vm.amount = Infinity;
    await settle();
    expect($<HTMLInputElement>("amount").value).toBe("");
    vm.amount = 6;
    await settle();
    vm.amount = -Infinity;
    await settle();
    expect($<HTMLInputElement>("amount").value).toBe("");
  });
});

describe.skipIf(!inBrowser)("a number typed in a real field", () => {
  it("keeps what the user types on the way to a number: 1., 1.05, 1e3", async () => {
    const { userEvent } = await import("vitest/browser");
    const { vm, $ } = drawn({ amount: null });
    await settle();
    const field = $<HTMLInputElement>("amount");
    await userEvent.click(field);
    await userEvent.keyboard("1.05");
    await settle();
    expect(field.value).toBe("1.05");
    expect(vm.amount).toBe(1.05);
    await userEvent.clear(field);
    await userEvent.keyboard("1e3");
    await settle();
    expect(field.value).toBe("1e3");
    expect(vm.amount).toBe(1000);
    vm.amount = 5;
    await settle();
    expect(field.value).toBe("5");
    vm.amount = null;
    await settle();
    expect(field.value).toBe("");
  });
});
