import { UIElement, html } from "@earkeep/framework";

export interface SlotMaybeProps {
  /** Draws the slot: without it, what the element is given is held out. */
  show?: boolean;
}

/** An element whose template draws its slot only sometimes. */
export class SlotMaybe extends UIElement<SlotMaybeProps> {
  render({ show = false }: SlotMaybeProps) {
    return html`<div class="box">${show ? html`<slot></slot>` : null}</div>`;
  }
}
