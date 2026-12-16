import { UIElement, html } from "@earkeep/framework";

/** Shows what it is given in an aside, beside a card it gives nothing: the
 * card's slots show their fallbacks. */
export class SlotAside extends UIElement {
  render() {
    return html`<aside><slot></slot></aside><x-slot-card></x-slot-card>`;
  }
}
