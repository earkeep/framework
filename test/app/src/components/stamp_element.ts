import { UIElement, html } from "@earkeep/framework";

/** A class named with a trailing Element: its tag leaves the suffix out (EL-6), so this is `<x-stamp>`. */
export class StampElement extends UIElement<{ label?: string }> {
  render({ label = "stamp" }: { label?: string }) {
    return html`<b class="stamp">${label}</b>`;
  }
}
