import { html } from "@earkeep/framework";
import { BaseCounterChip, type CounterChipProps } from "./BaseCounterChip";

export class CounterChip extends BaseCounterChip {
  render({ label }: CounterChipProps) {
    return html`<button @click=${() => this.count()}>${label}: ${this.clicks}</button>`;
  }
}
