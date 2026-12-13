import { UIElement, html, css, spread, type RestProps } from "@earkeep/framework";

export class Pill extends UIElement<{ label: string }> {
  static shadow = true;
  static styles = [
    css`
      span {
        color: rgb(0, 128, 0);
      }
    `,
  ];
  render({ label, rest }: { label: string } & RestProps) {
    return html`<span ${spread(rest)}>${label}</span>`;
  }
}
