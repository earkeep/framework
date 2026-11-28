import { UIElement, html } from "@earkeep/framework";

export class CustomTagged extends UIElement {
  static tag = "my-custom-thing";

  render() {
    return html`<b>custom</b>`;
  }
}
