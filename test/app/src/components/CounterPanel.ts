import { ViewElement, html } from "@earkeep/framework";

export const counterPanelRenders = { count: 0 };

export interface CounterPanelViewModel {
  readonly count: number;
  readonly doubled: number;
  increment(): void;
}

export class CounterPanel extends ViewElement<CounterPanelViewModel> {
  render(vm: CounterPanelViewModel) {
    counterPanelRenders.count++;
    return html`
      <span class="count">${vm.count}</span>
      <span class="doubled">${vm.doubled}</span>
      <button @click=${() => vm.increment()}>+</button>
    `;
  }
}
