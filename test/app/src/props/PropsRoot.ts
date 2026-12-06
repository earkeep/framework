import { container, ViewElement, html } from "@earkeep/framework";
import type { PropsRootViewModelImpl } from "./PropsRootViewModelImpl";

export interface PropsRootProps {
  label: string;
}

export interface PropsRootViewModel {
  readonly label: string;
}

/** Its view model is a class taking the element's props. */
@container<[typeof PropsRootViewModelImpl], []>()
export class PropsRoot extends ViewElement<PropsRootViewModel, PropsRootProps> {
  render(vm: PropsRootViewModel) {
    return html`<span class="label">${vm.label}</span>`;
  }
}
