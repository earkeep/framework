import { container, ViewElement, html } from "@earkeep/framework";
import type { CounterPanelViewModel } from "./counter_panel";

export interface ShadowFrameViewModel {
  readonly title: string;
}

/** A view element with a shadow root, with another view element inside it. */
@container<[], [ShadowFrameViewModel, CounterPanelViewModel]>()
export class ShadowFrame extends ViewElement<ShadowFrameViewModel> {
  static shadow = true;

  render(vm: ShadowFrameViewModel) {
    return html`<h2>${vm.title}</h2><x-counter-panel></x-counter-panel>`;
  }
}
