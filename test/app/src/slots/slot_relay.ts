import { UIElement, html } from "@earkeep/framework";

/** Passes what it is given on into a card's body: its own slot, among the
 * card's children (re-projection). */
export class SlotRelay extends UIElement {
  render() {
    return html`<x-slot-card><b slot="title">Relayed</b><slot></slot></x-slot-card>`;
  }
}
