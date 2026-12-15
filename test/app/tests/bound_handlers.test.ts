import { describe, expect, it } from "vitest";
import { html, type Template } from "@earkeep/framework";
import { BoundView, type BoundViewViewModel } from "../src/events/bound_view";
import { TemplateHost } from "../src/templates/template_host";
import { render } from "./helpers";

void BoundView;
void TemplateHost;

const click = (el: HTMLElement, name: string) => (el.querySelector(`.${name}`) as HTMLElement).click();

function view() {
  const log: string[] = [];
  const named = (name: string) => ({
    name,
    save(this: { name: string }, e: Event) {
      log.push(`${this.name}:${e.type}`);
    },
  });
  const vm = {
    ...named("vm"),
    log,
    missing: {} as never,
    nested: named("nested") as ({ name: string } & BoundViewViewModel["nested"]) | null,
    keyed: { save: named("keyed").save, other: undefined } as unknown as BoundViewViewModel["keyed"],
  };
  const el = render(BoundView, vm as unknown as BoundViewViewModel) as HTMLElement & { log: string[]; key: string };
  return { el, vm, log };
}

describe("a method passed as an event handler in a compiled template", () => {
  it("is called with the object it was read from as this (TPL-21)", () => {
    const { el, log } = view();
    click(el, "own");
    click(el, "vm");
    click(el, "private");
    expect(el.log).toEqual(["view:click:true", "private:click"]);
    expect(log).toEqual(["vm:click"]);
  });

  it("follows a path with ?. and [key], and does nothing when the method or its object is missing (TPL-21)", () => {
    const { el, vm, log } = view();
    click(el, "optional");
    click(el, "keyed");
    click(el, "missing");
    expect(log).toEqual(["nested:click", "undefined:click"]);
    vm.nested = null;
    click(el, "optional");
    expect(log).toEqual(["nested:click", "undefined:click"]);
  });

  it("does nothing when an object in the middle of the path is missing, and follows a ! or an as", () => {
    const { el, vm, log } = view();
    click(el, "deep");
    expect(log).toEqual([]);
    click(el, "nonnull");
    click(el, "cast");
    expect(log).toEqual(["nested:click", "nested:click"]);
    vm.nested = null;
    click(el, "nonnull");
    click(el, "cast");
    expect(log).toEqual(["nested:click", "nested:click"]);
  });

  it("reads the method when the event comes, so one replaced since the render is the one called (TPL-21)", () => {
    const { el, vm, log } = view();
    vm.keyed.save = function (this: unknown) {
      log.push("replaced");
    };
    click(el, "keyed");
    vm.keyed = { save: undefined };
    click(el, "keyed");
    el.key = "other";
    expect(log).toEqual(["replaced"]);
  });

  it("calls the handleEvent of an object", () => {
    const { el } = view();
    click(el, "object");
    expect(el.log).toEqual(["object:click"]);
  });
});

describe("a method passed as an event handler in a template the plugin did not compile", () => {
  it("is called with the component as this, as the runtime cannot know its object", () => {
    const seen: unknown[] = [];
    const object = {
      method(this: unknown) {
        seen.push(this);
      },
    };
    const vm = { render: (): Template => html`<button @click=${object.method}></button>` };
    const el = render(TemplateHost, vm);
    el.querySelector("button")!.click();
    expect(seen).toEqual([el]);
  });
});
