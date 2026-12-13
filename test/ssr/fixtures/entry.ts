/** An app's server module, as `earkeep-ssr --entry` loads it: it defines its elements and has a setup. */
import { customElements } from "../../../src/ssr/install.ts";
import { HTMLElement } from "../../../src/ssr/dom/nodes.ts";

if (!customElements.get("x-cli-page"))
  customElements.define(
    "x-cli-page",
    class extends HTMLElement {
      connectedCallback() {
        this.textContent = `rendered for ${(globalThis as { language?: string }).language}`;
      }
    },
  );

export function setup() {
  (globalThis as { language?: string }).language = navigator.language;
}
