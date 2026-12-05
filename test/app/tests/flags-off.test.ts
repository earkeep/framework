/**
 * The runtime with the build flags off, as a production build has them: no hot updates, no dev checks,
 * no server render. Vite defines the flags at build time; here each test takes fresh copies of the
 * modules it needs with flags.ts mocked, beside the copies the suite runs on.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { settle } from "./helpers";

// A browser cannot mock a module it has loaded already (the setup file loads these), so in happy-dom only.
const browser = !navigator.userAgent.includes("HappyDOM");

beforeEach(() => {
  if (browser) return;
  vi.resetModules();
  vi.doMock("../../../src/flags.ts", () => ({ DEV: false, HOT: false, SERVER_RENDER: false }));
});

const options = { host: null };
const box = () => document.body.appendChild(document.createElement("div"));

describe.skipIf(browser)("templates in a build", () => {
  it("prepares each template on its own, keeping none for a hot update", async () => {
    const { compiled, htmlCompiled, render, planStrings } = await import("../../../src/template.ts");
    const plan = planStrings(["<p>", "</p>"]);
    const a = box();
    const b = box();
    render(htmlCompiled(compiled(plan.html, plan.parts, plan.single), ["one"]), a, options);
    render(htmlCompiled(compiled(plan.html, plan.parts, plan.single), ["two"]), b, options);
    expect([a.textContent, b.textContent]).toEqual(["one", "two"]);
  });

  it("skips the checks of a template's plan", async () => {
    const { compiled, htmlCompiled, render } = await import("../../../src/template.ts");
    // An attribute part whose path leads to text, and a child part whose path leads to no marker.
    const onText = compiled("<p>text</p>", [[0, 0, [0], "class", ["", ""]]], 1);
    const noMarker = compiled("<p><i></i></p>", [[0, 0, [0]]], 1);
    expect(() => render(htmlCompiled(onText, ["x"]), box(), options)).not.toThrow(/is not on an element/);
    expect(() => render(htmlCompiled(noMarker, ["x"]), box(), options)).not.toThrow(/is not on a marker/);
  });

  it("does not check repeat() keys for duplicates", async () => {
    const { html, render, repeat } = await import("../../../src/template.ts");
    const el = box();
    expect(() =>
      render(
        html`<ul>${repeat(
          [1, 1],
          (n) => n,
          (n) => html`<li>${n}</li>`,
        )}</ul>`,
        el,
        options,
      ),
    ).not.toThrow();
  });
});

describe.skipIf(browser)("containers in a build", () => {
  it("reports a start() that fails, with no server render to wait for", async () => {
    const { attachContainer, registerMaker } = await import("../../../src/container.ts");
    const { reactive } = await import("../../../src/reactivity.ts");
    class Failer {
      start() {
        throw new Error("cannot start");
      }
    }
    registerMaker("flags:Failer", () => new Failer());
    const module = { __ekContainer: { providers: [], eager: ["flags:Failer"], file: "flags.container.ts" } };
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => {
      errors.push(e.error);
      e.preventDefault();
    };
    addEventListener("error", onError);
    try {
      attachContainer(box(), module as never, reactive({}));
      await settle();
    } finally {
      removeEventListener("error", onError);
    }
    expect(String(errors[0])).toContain("cannot start");
  });
});

describe.skipIf(browser)("elements in a build", () => {
  it("renders an element with no hot updates to keep track of", async () => {
    const { UIElement } = await import("../../../src/element.ts");
    const { html } = await import("../../../src/template.ts");
    class FlagsHello extends UIElement {
      render() {
        return html`<b>hi</b>`;
      }
    }
    customElements.define("x-flags-hello", FlagsHello);
    const el = document.body.appendChild(document.createElement("x-flags-hello"));
    await settle();
    expect(el.textContent).toBe("hi");
  });

  it("waits for a model that is still loading, with no server render to tell", async () => {
    const { ViewElement, defineComponent } = await import("../../../src/element.ts");
    const { InjectEvent } = await import("../../../src/container.ts");
    const { html } = await import("../../../src/template.ts");
    class FlagsWaiting extends ViewElement<{ label: string }> {
      render(vm: { label: string }) {
        return html`<b>${vm.label}</b>`;
      }
    }
    defineComponent(FlagsWaiting as never, { kind: "view", tag: "x-flags-waiting", token: "flags:Waiting", props: {} });
    customElements.define("x-flags-waiting", FlagsWaiting);
    const host = box();
    host.addEventListener(InjectEvent.type, (e) => {
      (e as InstanceType<typeof InjectEvent>).answer(Promise.resolve({ label: "loaded" }));
      e.stopPropagation();
    });
    const el = host.appendChild(document.createElement("x-flags-waiting"));
    await settle();
    expect(el.textContent).toBe("loaded");
  });
});

describe.skipIf(browser)("overlays in a build", () => {
  it("builds and starts what its services file holds, with no server state to restore and none to write", async () => {
    const { Overlay } = await import("../../../src/overlay.ts");
    class Counter {
      n = 0;
      restore() {
        this.n = -1;
      }
    }
    const member = {
      token: "flags#Counter",
      label: "Counter",
      kind: "class" as const,
      provides: ["flags#Counter"],
      module: 0,
      name: "Counter",
      deps: [],
    };
    const host = document.createElement("x-flags-overlay");
    box().append(host);
    const overlay = new Overlay(host, { imports: [() => Promise.resolve({ Counter })], files: [], members: [member] });
    await overlay.whenStarted();
    expect((overlay.resolve("flags#Counter") as Counter).n).toBe(0);
    await overlay.dispose();
  });
});
