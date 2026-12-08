import { UIElement, html, spread } from "@earkeep/framework";

export interface SpreadRowProps {
  attrs: Record<string, unknown>;
  title?: string;
  /** Spread as the object itself, without the helper. */
  plain?: Record<string, unknown>;
}

/** A spread in the middle of a tag, with a binding and a static attribute on either side. */
export class SpreadRow extends UIElement<SpreadRowProps> {
  render({ attrs, title, plain }: SpreadRowProps) {
    return html`<ul>
      <li class="first" ${spread(attrs)} title=${title} lang="en">row</li>
      <li class="second" data-before="1" ${plain}>plain</li>
    </ul>`;
  }
}
