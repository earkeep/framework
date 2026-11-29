import { UIElement, html } from "@earkeep/framework";

export interface SlotParentProps {
  title?: string;
  body?: string;
}

/** Fills a card from its own template: its parts sit among the card's
 * slotted content. */
export class SlotParent extends UIElement<SlotParentProps> {
  render({ title = "", body = "" }: SlotParentProps) {
    return html`<x-slot-card><span class="t" slot="title">${title}</span><p class="b">${body}</p></x-slot-card>`;
  }
}
