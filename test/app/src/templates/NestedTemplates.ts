import { UIElement, html } from "@earkeep/framework";

export interface NestedTemplatesProps {
  label: string;
}

/** Templates used directly as values of another template, which the compiler wraps in thunks. */
export class NestedTemplates extends UIElement<NestedTemplatesProps> {
  render({ label }: NestedTemplatesProps) {
    return html`<p>${html`<i>\\u{zz}</i>`}${html`<b>${label}</b>`}</p>`;
  }
}
