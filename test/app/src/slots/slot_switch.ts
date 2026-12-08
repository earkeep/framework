import { UIElement, html } from "@earkeep/framework";

export interface SlotSwitchProps {
  which?: "a" | "b";
  open?: boolean;
}

/** Fills a card's default slot with a part of its own template straight
 * among the card's children: what the part shows changes while slotted. */
export class SlotSwitch extends UIElement<SlotSwitchProps> {
  render({ which = "a", open = true }: SlotSwitchProps) {
    return html`<x-slot-card .open=${open}>${which === "a" ? html`<p class="a">A</p>` : html`<p class="b">B</p>`}</x-slot-card>`;
  }
}
