import { UIElement, html } from "@earkeep/framework";

export interface AccessorPropProps {
  value?: string;
  plain?: string;
  fixed?: string;
}

/** An element that declares `value` as a prop and also has its own accessor of that name (as a select does), so
 * the accessor, not the framework's, owns it; `plain` is a declared prop with no accessor. */
export class AccessorProp extends UIElement<AccessorPropProps> {
  setCalls: string[] = [];
  chosen = "";

  get value(): string {
    return this.chosen;
  }
  set value(v: string) {
    this.setCalls.push(v);
    this.chosen = v.toUpperCase();
  }

  /** A prop whose class accessor has a getter only: no setter to set it through, so the props hold it. */
  get fixed(): string | undefined {
    return "getter";
  }

  render({ plain, fixed }: AccessorPropProps) {
    return html`<span class="chosen">${this.chosen}</span><span class="plain">${plain ?? ""}</span><span class="fixed">${fixed ?? ""}</span>`;
  }
}
