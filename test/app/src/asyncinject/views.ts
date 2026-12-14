import { ViewElement, html } from "@earkeep/framework";

export interface Label {
  readonly label: string;
}

export interface AsyncHydrateViewModel extends Label {
  readonly count: number;
  inc(): void;
}
export interface AsyncPlainViewModel extends Label {}
export interface AsyncOwnViewModel extends Label {}
export interface AsyncRootViewModel extends Label {}
export interface AsyncFrameViewModel extends Label {}
export interface AsyncShadowFrameViewModel extends Label {}
export interface AsyncLeafViewModel extends Label {}

/** No renderLoading, no renderError. */
export class AsyncPlain extends ViewElement<AsyncPlainViewModel> {
  render(vm: Label) {
    return html`<p class="plain">${vm.label}</p>`;
  }
}

/** Its own renderLoading and renderError. */
export class AsyncOwn extends ViewElement<AsyncOwnViewModel> {
  render(vm: Label) {
    return html`<p class="own">${vm.label}</p>`;
  }
  /** Reads the ViewModel from outside the render, as a method passed by path does. */
  label() {
    return this.vm.label;
  }
  renderLoading() {
    return html`<i class="own-loading">own loading</i>`;
  }
  renderError(error: unknown) {
    return html`<b class="own-error">own failed: ${String(error)}</b>`;
  }
}

/** Draws a plain view and an own one, and has the root's methods for them. */
export class AsyncRoot extends ViewElement<AsyncRootViewModel> {
  render(vm: Label) {
    return html`<h1>${vm.label}</h1>
      <x-async-plain></x-async-plain>`;
  }
  renderLoading(waiting: HTMLElement) {
    return html`<i class="root-loading">root loading for ${waiting.localName}</i>`;
  }
  renderError(error: unknown, waiting: HTMLElement) {
    return html`<b class="root-error">root failed for ${waiting.localName}: ${String(error)}</b>`;
  }
}

/** Shows what it is given between its tags. */
export class AsyncFrame extends ViewElement<AsyncFrameViewModel> {
  render(vm: Label) {
    return html`<section class="frame">${vm.label}<slot></slot></section>`;
  }
}

export class AsyncShadowFrame extends ViewElement<AsyncShadowFrameViewModel> {
  static shadow = true;
  render(vm: Label) {
    return html`<section class="frame">${vm.label}<slot></slot></section>`;
  }
}

/** A view that asks for its model; counted by the tests. */
export class AsyncLeaf extends ViewElement<AsyncLeafViewModel> {
  render(vm: Label) {
    return html`<span class="leaf">${vm.label}</span>`;
  }
}

/** Drawn as the server drew it (the same template as the server renderer's AsyncLate (test/ssr/app/src/async_late.ts)). */
export class AsyncHydrate extends ViewElement<AsyncHydrateViewModel> {
  render(vm: AsyncHydrateViewModel) {
    return html`<p class="late">${vm.label}</p><button @click=${() => vm.inc()}>count ${vm.count}</button>`;
  }
  renderLoading() {
    return html`<i class="hydrate-loading">loading</i>`;
  }
  renderError(error: unknown) {
    return html`<b class="hydrate-error">failed: ${String(error)}</b>`;
  }
}
