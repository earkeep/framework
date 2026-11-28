import { ViewElement, html } from "@earkeep/framework";
import * as container from "./EffectsApp.container";

export interface EffectsAppViewModel {
  readonly name: string;
}

export class EffectsApp extends ViewElement<EffectsAppViewModel> {
  static container = container;

  render(vm: EffectsAppViewModel) {
    return html`<p>${vm.name}</p>`;
  }
}
