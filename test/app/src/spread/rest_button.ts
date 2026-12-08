import { UIElement, html, spread, type RestProps } from "@earkeep/framework";

export interface RestButtonProps {
  label?: string;
}

/** Forwards what it does not declare to the button it draws. */
export class RestButton extends UIElement<RestButtonProps> {
  render(props: RestButtonProps & RestProps) {
    return html`<button class="inner" ${spread(props.rest)}>${props.label}</button>`;
  }
}
