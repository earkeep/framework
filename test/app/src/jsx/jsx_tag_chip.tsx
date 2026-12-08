import { UIElement } from "@earkeep/framework";

export interface JsxTagChipProps {
  label: string;
  removable?: boolean;
}

/** `TagChip` written in JSX. */
export class JsxTagChip extends UIElement<JsxTagChipProps> {
  render({ label, removable }: JsxTagChipProps) {
    return (
      <span class="tag">
        {label}
        {removable ? <button on:click={() => this.dispatchEvent(new CustomEvent("remove", { bubbles: true }))}>×</button> : null}
      </span>
    );
  }
}
