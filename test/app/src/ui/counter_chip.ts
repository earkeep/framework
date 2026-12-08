import { html } from "@earkeep/framework";
import { BaseCounterChip, type CounterChipProps } from "./base_counter_chip";

export class CounterChip extends BaseCounterChip {
  render({ label }: CounterChipProps) {
    return html`<button @click=${() => this.count()}>${label}: ${this.clicks}</button>`;
  }
}
