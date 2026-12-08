import { UIElement, html } from "@earkeep/framework";

export interface RefParentProps {
  show?: boolean;
}

/** Draws an x-ref-in-rendered inside its own template. */
export class RefParent extends UIElement<RefParentProps> {
  render({ show = true }: RefParentProps) {
    return html`<section>${show ? html`<x-ref-in-rendered></x-ref-in-rendered>` : null}</section>`;
  }
}
