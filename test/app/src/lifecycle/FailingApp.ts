import { ViewElement, html } from "@earkeep/framework";
import * as container from "./FailingApp.container";

export interface FailingAppViewModel {
  readonly name: string;
}

export class FailingApp extends ViewElement<FailingAppViewModel> {
  static container = container;

  render(vm: FailingAppViewModel) {
    return html`<p>${vm.name}</p>`;
  }
}
