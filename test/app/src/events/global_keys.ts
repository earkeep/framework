import { UIElement, html } from "@earkeep/framework";

export interface GlobalKeysProps {
  /** Draws the part that listens: off, nothing listens. */
  listening?: boolean;
}

/** Hears keys pressed anywhere on the page, and the window resized, while
 * its listening part is drawn. */
export class GlobalKeys extends UIElement<GlobalKeysProps> {
  keys: string[] = [];
  resizes = 0;

  render({ listening = true }: GlobalKeysProps) {
    return html`<div class="keys">${listening ? html`<span class="ear" @document:keydown=${(e: KeyboardEvent) => this.keys.push(e.key)} @window:resize=${() => this.resizes++}></span>` : null}</div>`;
  }
}
