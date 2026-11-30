import { UIElement, html } from "@earkeep/framework";

export interface SlotTwiceProps {
  /** Draws a second default slot before the first: the first in the page takes the content. */
  early?: boolean;
}

/** An element with two slots of one name, one of them drawn only sometimes, before the other. */
export class SlotTwice extends UIElement<SlotTwiceProps> {
  render({ early = false }: SlotTwiceProps) {
    return html`<div class="box">${early ? html`<p class="early"><slot></slot></p>` : null}<p class="late"><slot></slot></p></div>`;
  }
}
