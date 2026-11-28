import { ViewElement, html } from "@earkeep/framework";
import * as container from "./LifecycleApp.container";

export interface LifecycleAppViewModel {
  readonly name: string;
}

export class LifecycleApp extends ViewElement<LifecycleAppViewModel> {
  static container = container;

  render(vm: LifecycleAppViewModel) {
    return html`<p>${vm.name}</p>`;
  }
}
