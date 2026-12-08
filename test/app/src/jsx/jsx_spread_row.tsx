import { UIElement } from "@earkeep/framework";

export interface JsxSpreadRowProps {
  attrs: Record<string, unknown>;
  title?: string;
  plain?: Record<string, unknown>;
}

/** `SpreadRow` written in JSX: a spread in the middle of a tag, a binding and a static attribute on either side. */
export class JsxSpreadRow extends UIElement<JsxSpreadRowProps> {
  render({ attrs, title, plain }: JsxSpreadRowProps) {
    return (
      <ul>
        <li class="first" {...attrs} title={title} lang="en">
          row
        </li>
        <li class="second" data-before="1" {...plain}>
          plain
        </li>
      </ul>
    );
  }
}
