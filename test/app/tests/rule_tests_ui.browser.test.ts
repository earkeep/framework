/**
 * Black-box tests for spec rules of event delegation, whose behavior is the browser's: propagation order across the
 * document, and what a handler's stopPropagation() reaches. The browser project runs them in Chrome, the app project
 * in happy-dom. The rule's ID is in the title, which is what ties the test to the spec.
 */
import { describe, it, expect } from "vitest";
import { html, type Template } from "@earkeep/framework";
import { TemplateHost } from "../src/templates/template_host";
import { flush } from "@earkeep/framework";
import { mount, mountRoot, render, text } from "./helpers";

/** Render a template that reads from `state`. */
function show<S extends object>(state: S, template: (s: S) => Template) {
  const vm = Object.assign(state, { render: (): Template => template(vm) });
  return { el: render(TemplateHost, vm), vm };
}

describe("delegated events", () => {
  it("TPL-7: a native listener on an ancestor runs before a template's handler for a delegated type", () => {
    const order: string[] = [];
    const { el } = show({}, () => html`<div class="outer"><button @click=${() => order.push("template")}>x</button></div>`);
    el.querySelector(".outer")!.addEventListener("click", () => order.push("native"));
    el.querySelector("button")!.click();
    expect(order).toEqual(["native", "template"]);
  });

  it("TPL-7: stopPropagation() in a handler stops the handlers above it and the template's @document: listeners of the type", () => {
    const heard: string[] = [];
    const { el } = show(
      {},
      () =>
        html`<div @click=${() => heard.push("outer")}>
          <button @click=${(e: Event) => (heard.push("inner"), e.stopPropagation())}>stop</button>
          <i @click=${() => heard.push("sibling")}>go</i>
        </div>
        <b @document:click=${() => heard.push("document")}>d</b>`,
    );
    el.querySelector("button")!.click();
    expect(heard).toEqual(["inner"]);
    // Without a stop the same click reaches the outer handler and the document's.
    el.querySelector("i")!.click();
    expect(heard).toEqual(["inner", "sibling", "outer", "document"]);
  });

  it("TPL-7: an event that is not one of the common bubbling types gets a listener on its element itself", () => {
    const heard: string[] = [];
    const { el } = show({}, () => html`<div><button @pointerover=${() => heard.push("button")}>x</button></div>`);
    // pointerover is no delegated type: its listener is on the button, so it runs before a native one on an ancestor.
    el.querySelector("div")!.addEventListener("pointerover", () => heard.push("ancestor"));
    el.querySelector("button")!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(heard).toEqual(["button", "ancestor"]);
  });

  it("TPL-7: inside a shadow root the one listener per type is on that root, between an ancestor's native listener and the host's", () => {
    const frame = mount("x-shadow-frame", undefined, mountRoot());
    const panel = frame.shadowRoot!.querySelector("x-counter-panel")!;
    const seen: string[] = [];
    // Below the shadow root: runs before the template's handler, so the count is still 0.
    panel.addEventListener("click", () => seen.push(`panel:${text(panel, ".count")}`));
    // Above it, on the host: runs after the root's listener, which already drew what the handler changed.
    frame.addEventListener("click", () => seen.push(`host:${text(panel, ".count")}`));
    panel.querySelector("button")!.click();
    flush();
    expect(seen).toEqual(["panel:0", "host:1"]);
  });
});
