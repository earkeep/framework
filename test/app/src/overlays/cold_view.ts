import { ViewElement, container, html } from "@earkeep/framework";
import type { ColdViewModelImpl } from "./cold.services.ts";
import type { ColdViewModel } from "./types.ts";

@container<[typeof ColdViewModelImpl], []>()
export class ColdView extends ViewElement<ColdViewModel> {
  render(vm: ColdViewModel) {
    return html`<b class="cold">${vm.text}</b>`;
  }
}
