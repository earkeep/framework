import { UIElement } from "@earkeep/framework";

export interface JsxTextProps {
  name?: string;
}

/** Text written across lines in JSX: how it is trimmed, joined and escaped (TPL-5). */
export class JsxText extends UIElement<JsxTextProps> {
  render({ name = "Ada" }: JsxTextProps) {
    // prettier-ignore
    return (
      <div>
        <p class="lines">
          first line

          second line
        </p>
        <p class="space">
          <b>one</b>
          {" "}
          <i>two</i>
        </p>
        <p class="entity">Fish &amp; chips</p>
        <p class="expression">{"<b>" + name + "</b>"}</p>
      </div>
    );
  }
}
