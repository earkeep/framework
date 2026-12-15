import { UIElement, html, repeat } from "@earkeep/framework";

export interface TallyListProps {
  names: string[];
}

/** Draws a tally row per name, keyed by the name. */
export class TallyList extends UIElement<TallyListProps> {
  render({ names }: TallyListProps) {
    return html`${repeat(
      names,
      (name) => name,
      (name) => html`<x-tally-row name=${name}></x-tally-row>`,
    )}`;
  }
}
