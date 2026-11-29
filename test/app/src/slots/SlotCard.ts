import { UIElement, html } from "@earkeep/framework";

export interface SlotCardProps {
  /** Draws the body: closed, the body's slot is not drawn at all. */
  open?: boolean;
}

/** A card with a named slot for its title, and the body's default slot with
 * a fallback for when nothing is given. */
export class SlotCard extends UIElement<SlotCardProps> {
  render({ open = true }: SlotCardProps) {
    return html`<section class="card"><h2 class="title"><slot name="title">Untitled</slot></h2>${open ? html`<div class="body"><slot><p class="empty">Nothing here</p></slot></div>` : null}</section>`;
  }
}
