import { ViewElement, html } from "@earkeep/framework";
import * as container from "./AbortApp.container";

export interface AbortAppViewModel {
  readonly name: string;
}

export class AbortApp extends ViewElement<AbortAppViewModel> {
  static container = container;

  render(vm: AbortAppViewModel) {
    return html`<p>${vm.name}</p>`;
  }
}
