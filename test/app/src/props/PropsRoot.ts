import { ViewElement, html } from "@earkeep/framework";
import * as container from "./PropsRoot.container";

export interface PropsRootProps {
  label: string;
}

export interface PropsRootViewModel {
  readonly label: string;
}

/** Its view model comes through a provider that depends on a class taking
 * the element's props. */
export class PropsRoot extends ViewElement<PropsRootViewModel, PropsRootProps> {
  static container = container;

  render(vm: PropsRootViewModel) {
    return html`<span class="label">${vm.label}</span>`;
  }
}
