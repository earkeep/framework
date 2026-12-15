import { ViewElement, container, html } from "@earkeep/framework";
import type { GuardedViewModel, ProbeProps, ProbeViewModel, QuietViewModel, SignalViewModel } from "./types.ts";
import type { ProbeViewModelImpl, QuietViewModelImpl, SignalViewModelImpl } from "./models.ts";

/** Provides a services file whose services start with a signal, and one that fails to start. */
@container<[typeof import("./guarded.services.ts")], []>()
export class GuardedView extends ViewElement<GuardedViewModel> {
  render(vm: GuardedViewModel) {
    return html`<p class="state">${vm.state}</p>
      <p class="data">${vm.data}</p>`;
  }
}

@container<[typeof SignalViewModelImpl], []>()
export class SignalView extends ViewElement<SignalViewModel> {
  render(vm: SignalViewModel) {
    return html`<i>${vm.online ? "online" : "offline"}</i>`;
  }
}

@container<[typeof QuietViewModelImpl], []>()
export class QuietView extends ViewElement<QuietViewModel> {
  render(vm: QuietViewModel) {
    return html`<i>${vm.online ? "online" : "offline"}</i>`;
  }
}

/** Its ViewModel is a class that takes the element's props. */
@container<[typeof ProbeViewModelImpl], []>()
export class ProbeView extends ViewElement<ProbeViewModel, ProbeProps> {
  render(vm: ProbeViewModel) {
    return html`<b>${vm.shown}</b>`;
  }
}
