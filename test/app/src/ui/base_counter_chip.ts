import { UIElement } from "@earkeep/framework";

export interface CounterChipProps {
  label: string;
}

/** Shared behaviour for chips that count clicks. Abstract: a base for elements, not an element. */
export abstract class BaseCounterChip extends UIElement<CounterChipProps> {
  clicks = 0;

  protected count() {
    this.clicks += 1;
  }
}
