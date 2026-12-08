import { UIElement, html } from "@earkeep/framework";

export interface RefConnectedProps {
  open?: boolean;
}

/** Notes whether its refs' elements are in the page when their callbacks
 * run: a dialog opened from its ref, and one nested a template deeper. */
export class RefConnected extends UIElement<RefConnectedProps> {
  seen: boolean[] = [];

  #note = (el: Element | null) => {
    if (el) this.seen.push(el.isConnected);
  };

  render({ open = false }: RefConnectedProps) {
    return html`<div ref=${this.#note}>${open ? html`<section><dialog ref=${this.#note}></dialog></section>` : null}</div>`;
  }
}
