import { ViewElement, html } from "@earkeep/framework";

export interface WorkFieldViewModel {
  readonly label: string;
  text: string;
}

export class WorkField extends ViewElement<WorkFieldViewModel> {
  render(vm: WorkFieldViewModel) {
    return html`<span class="label">${vm.label}</span><span class="text">${vm.text}</span>`;
  }
}
