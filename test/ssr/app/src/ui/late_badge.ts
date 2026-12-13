import { UIElement, html } from "@earkeep/framework";

/** Loaded on first use, after a while: every page drawing it waits. */
export class LateBadge extends UIElement {
  render() {
    return html`<b>late</b>`;
  }
}
