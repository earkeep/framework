import { UIElement, html, type RestProps } from "@earkeep/framework";

export interface FieldHolderProps {
  /** An object-kind prop: it has no attribute. */
  items?: string[];
}

/** Takes data through a plain public field, and shows what its rest props hold. */
export class FieldHolder extends UIElement<FieldHolderProps> {
  foo = 1;
  render(props: FieldHolderProps & RestProps) {
    return html`<i class="foo">${String(this.foo)}</i><b class="rest">${Object.keys(props.rest).sort().join(",")}</b>`;
  }
}
