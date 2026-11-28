import { UIElement, html, css } from "@earkeep/framework";

export interface ShadowBadgeProps {
  text: string;
}

export class ShadowBadge extends UIElement<ShadowBadgeProps> {
  static shadow = true;
  static styles = [css`:host { display: inline-block; } span { color: rgb(255, 0, 0); }`];

  render({ text }: ShadowBadgeProps) {
    return html`<span>${text}</span>`;
  }
}
