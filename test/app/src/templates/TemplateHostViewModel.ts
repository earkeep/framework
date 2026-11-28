import { html } from "@earkeep/framework";
import type { TemplateHostViewModel as ViewModel } from "./TemplateHost";

export class TemplateHostViewModel implements ViewModel {
  render() {
    return html`<p>default</p>`;
  }
}
