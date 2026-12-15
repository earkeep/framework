import { ViewElement, container, html } from "@earkeep/framework";
import type {
  CycleViewModel,
  GuardedViewModel,
  LazyViewModel,
  OrderViewModel,
  ProbeProps,
  ProbeViewModel,
  QuietViewModel,
  SignalViewModel,
  WatchViewModel,
} from "./types.ts";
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

@container<[typeof import("./cycle.services.ts")], []>()
export class CycleView extends ViewElement<CycleViewModel> {
  render(vm: CycleViewModel) {
    return html`<p class="text">${vm.text}</p>`;
  }
}

@container<[typeof import("./watch.services.ts")], []>()
export class WatchView extends ViewElement<WatchViewModel> {
  render(vm: WatchViewModel) {
    return html`<button @click=${vm.bump}>${vm.n}</button>`;
  }
}

@container<[typeof import("./lazy.services.ts")], []>()
export class LazyView extends ViewElement<LazyViewModel> {
  render(vm: LazyViewModel) {
    return html`<p>${vm.shown}</p>
      <button class="later" @click=${vm.checkLater}>later</button>
      <button class="items" @click=${vm.makeItems}>items</button>`;
  }
}

@container<[typeof import("./order.services.ts")], []>()
export class OrderView extends ViewElement<OrderViewModel> {
  render(vm: OrderViewModel) {
    return html`<p class="text">${vm.text}</p>`;
  }
}
