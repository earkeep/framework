import { ViewElement, html } from "@earkeep/framework";
import * as container from "./ModeApp.container";

export interface ModeAppViewModel {
  readonly message: string;
}

export class ModeApp extends ViewElement<ModeAppViewModel> {
  static container = container;

  render(vm: ModeAppViewModel) {
    return html`<p>${vm.message}</p>`;
  }
}
