import { describe, expect, it, vi } from "vitest";
import { RestButton } from "../src/spread/rest_button";
import { html, type Template, flush } from "@earkeep/framework";

import { TemplateHost } from "../src/templates/template_host";
import { mount, render, settle } from "./helpers";

void TemplateHost;

function show<S extends object>(state: S, template: (s: S) => Template) {
  const vm = Object.assign(state, { render: (): Template => template(vm) });
  return { el: render(TemplateHost, vm), vm };
}

void RestButton;

type Button = HTMLElement & { label?: string; foo?: unknown };

const rest = async (setup?: (el: Button) => void) => {
  const el = mount<Button>("x-rest-button", setup);
  await settle();
  return { el, button: el.querySelector("button")! };
};

describe("rest props", () => {
  it("carry the attributes that no prop declares, and a spread hands them to a child (EL-9)", async () => {
    const { button } = await rest((el) => {
      el.setAttribute("data-act", "go");
      el.setAttribute("aria-label", "Go");
      el.setAttribute("label", "declared, so not rest");
      el.setAttribute("slot", "also not");
    });
    expect(button.getAttribute("data-act")).toBe("go");
    expect(button.getAttribute("aria-label")).toBe("Go");
    expect(button.hasAttribute("label")).toBe(false);
    expect(button.hasAttribute("slot")).toBe(false);
    expect(button.textContent).toBe("declared, so not rest");
  });

  it("follow the attributes when they change or go (EL-10)", async () => {
    const { el, button } = await rest((el) => el.setAttribute("data-a", "1"));
    el.setAttribute("data-a", "2");
    el.setAttribute("data-b", "x");
    await settle();
    expect(button.getAttribute("data-a")).toBe("2");
    expect(button.getAttribute("data-b")).toBe("x");
    el.removeAttribute("data-a");
    await settle();
    expect(button.hasAttribute("data-a")).toBe(false);
    expect(button.getAttribute("data-b")).toBe("x");
  });

  it("carry a class and a style given at the use site", async () => {
    const { button } = await rest((el) => {
      el.setAttribute("class", "wide");
      el.setAttribute("style", "color: red");
    });
    expect(button.getAttribute("class")).toBe("wide");
    expect(button.getAttribute("style")).toBe("color: red");
  });

  it("carry the undeclared properties a template or a spread sets, reactively (EL-9)", async () => {
    const value = { n: 1 };
    const { el: host, vm } = show(
      { title: "one" as string | undefined },
      (s) => html`<x-rest-button label="L" .foo=${value} .bar=${s.title}></x-rest-button>`,
    );
    await settle();
    const button = host.querySelector("button") as HTMLElement & { foo?: unknown; bar?: unknown };
    expect(button.foo).toEqual(value);
    expect(button.getAttribute("bar")).toBe("one");
    vm.title = "two";
    await flush();
    await settle();
    expect(button.getAttribute("bar")).toBe("two");
    vm.title = undefined;
    await flush();
    await settle();
    expect(button.hasAttribute("bar")).toBe(false);
  });

  it.skipIf(navigator.userAgent.includes("HappyDOM"))(
    "carry the properties set on an element before its class was defined (EL-3)",
    async () => {
      const holder = document.createElement("template");
      holder.innerHTML = "<x-rest-button></x-rest-button>";
      const el = holder.content.firstElementChild as Button & { declared?: string };
      (el as unknown as Record<string, unknown>).foo = "early";
      el.label = "declared early";
      document.body.append(el);
      await settle();
      const button = el.querySelector("button")! as HTMLElement & { foo?: unknown };
      expect(button.getAttribute("foo")).toBe("early");
      expect(button.textContent).toBe("declared early");
      // It stays as it was set (EL-3), and is a rest prop too.
      expect((el as unknown as { foo?: string }).foo).toBe("early");
    },
  );

  it("are read in a server render without watching the attributes (EL-10)", async () => {
    document.documentElement.setAttribute("data-earkeep-render", "server");
    const { el, button } = await rest((el) => el.setAttribute("data-a", "1"));
    expect(button.getAttribute("data-a")).toBe("1");
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    el.setAttribute("data-a", "2");
    await settle();
    expect(button.getAttribute("data-a")).toBe("1");
    expect(observe).not.toHaveBeenCalled();
    document.documentElement.removeAttribute("data-earkeep-render");
  });
});
