import { UIElement, html } from "@earkeep/framework";

/** A shadow-DOM host that shows what it is given: its light children are not its drawing. */
export class ShadowBox extends UIElement {
  static shadow = true;

  render() {
    return html`<span><slot></slot></span>`;
  }
}
