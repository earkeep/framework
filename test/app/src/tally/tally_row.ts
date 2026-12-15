import { container, ViewElement, html } from "@earkeep/framework";

export interface TallyRowProps {
  name: string;
}

export interface TallyRowViewModel {
  readonly count: number;
  bump(): void;
}

/** A row whose ViewModel holds its own count, built for the row from its props. */
@container<[], [TallyRowViewModel]>()
export class TallyRow extends ViewElement<TallyRowViewModel, TallyRowProps> {
  render(vm: TallyRowViewModel, props: TallyRowProps) {
    return html`<button class="tally" @click=${vm.bump}>${props.name}: ${vm.count}</button>`;
  }
}
