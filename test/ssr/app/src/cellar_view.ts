import { ViewElement, container, html } from "@earkeep/framework";
import type { CellarViewModelImpl } from "./cellar.services.ts";

export interface CellarViewModel {
  readonly text: string;
}

@container<[typeof CellarViewModelImpl], []>()
export class CellarView extends ViewElement<CellarViewModel> {
  render(vm: CellarViewModel) {
    return html`<p class="cellar">${vm.text}</p>`;
  }
  renderLoading() {
    return html`<i>loading</i>`;
  }
}
