import { ViewElement, html } from "@earkeep/framework";

export interface AsyncLateViewModel {
  readonly label: string;
  readonly count: number;
  inc(): void;
}

/** Its model comes from a promise: the server render waits for it. */
export class AsyncLate extends ViewElement<AsyncLateViewModel> {
  render(vm: AsyncLateViewModel) {
    // The markup is pasted into the framework browser test as it is.
    // prettier-ignore
    return html`<p class="late">${vm.label}</p><button @click=${() => vm.inc()}>count ${vm.count}</button>`;
  }
  renderLoading() {
    return html`<i>loading</i>`;
  }
  renderError(error: unknown) {
    return html`<b>failed: ${String(error)}</b>`;
  }
}
