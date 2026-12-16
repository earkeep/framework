import { UIElement, html } from "@earkeep/framework";

/** Passes what it is given on into a shadow-DOM host's light children: its own slot, among the nodes of another host
 * whose drawing is its shadow root, not those children. */
export class SlotThrough extends UIElement {
  render() {
    return html`<x-shadow-box><slot></slot></x-shadow-box>`;
  }
}
