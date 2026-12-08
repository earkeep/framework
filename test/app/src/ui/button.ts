import { UIElement, html } from "@earkeep/framework";

export interface ButtonProps {
  label: string;
  variant?: string;
}

/** UI elements may have one-word names: <x-button>. */
export class Button extends UIElement<ButtonProps> {
  render({ label, variant }: ButtonProps) {
    return html`<button class=${variant ?? "primary"}>${label}</button>`;
  }
}
