import { UIElement, html } from "@earkeep/framework";

export interface DisclosureProps {
  summary: string;
}

/** Local state lives in the element, like a native <details>. */
export class Disclosure extends UIElement<DisclosureProps> {
  open = false;

  render({ summary }: DisclosureProps) {
    return html`
      <button class="toggle" @click=${() => {
        this.open = !this.open;
        this.dispatchEvent(new CustomEvent("toggle-open", { bubbles: true, detail: this.open }));
      }}>${summary}</button>
      ${this.open ? html`<div class="body">Details</div>` : null}
    `;
  }
}
