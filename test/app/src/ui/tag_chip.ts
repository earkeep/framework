import { UIElement, html } from "@earkeep/framework";

export interface TagChipProps {
  label: string;
  removable?: boolean;
}

export class TagChip extends UIElement<TagChipProps> {
  render({ label, removable }: TagChipProps) {
    return html`
      <span class="tag">
        ${label}
        ${
          removable
            ? html`
          <button @click=${() => this.dispatchEvent(new CustomEvent("remove", { bubbles: true }))}>×</button>
        `
            : null
        }
      </span>
    `;
  }
}
