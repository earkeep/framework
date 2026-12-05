import { ViewElement, container, html } from "@earkeep/framework";
import type { ShelfRowViewModel } from "./types.ts";

/** Two views that render each other, one level deep: a tree's branches. A test walks the manifest, never the DOM. */
@container<[], [ShelfRowViewModel]>()
export class LoopAView extends ViewElement<ShelfRowViewModel> {
  render(vm: ShelfRowViewModel) {
    return html`<b>${vm.text}</b>${vm.text === "deeper" ? html`<x-loop-b></x-loop-b>` : ""}`;
  }
}

@container<[], [ShelfRowViewModel]>()
export class LoopBView extends ViewElement<ShelfRowViewModel> {
  render(vm: ShelfRowViewModel) {
    return html`<i>${vm.text}</i>${vm.text === "deeper" ? html`<x-loop-a></x-loop-a>` : ""}`;
  }
}
