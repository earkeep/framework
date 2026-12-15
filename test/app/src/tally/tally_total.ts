import { container, ViewElement, html } from "@earkeep/framework";

export interface TallyTotalViewModel {
  readonly clicks: number;
  click(): void;
}

/** A view whose ViewModel takes no props: one is built and shared, and keeps its own count. */
@container<[], [TallyTotalViewModel]>()
export class TallyTotal extends ViewElement<TallyTotalViewModel> {
  render(vm: TallyTotalViewModel) {
    return html`<button class="total" @click=${vm.click}>${vm.clicks}</button>`;
  }
}
