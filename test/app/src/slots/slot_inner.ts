import { UIElement, html } from "@earkeep/framework";

/** Shows what it is given in a div, beside a card it gives a paragraph of its own template: that card's drawing
 * holds slots too, and they are the card's, not this element's. */
export class SlotInner extends UIElement {
  render() {
    return html`<div><slot></slot></div><x-slot-card><p class="s">static</p></x-slot-card>`;
  }
}
