import { ViewElement, container, html } from "@earkeep/framework";
import type { Backend, ShelfRowProps, ShelfRowViewModel, ShelfViewModel } from "./types.ts";
import type { ShelfRowViewModelImpl } from "./models.ts";

/** Provides its services file (loaded as this view connects) and the rows' view model class. */
@container<[typeof import("./shelf.services.ts"), typeof ShelfRowViewModelImpl], [Backend]>()
export class ShelfView extends ViewElement<ShelfViewModel> {
  render(vm: ShelfViewModel) {
    return html`<h2 class="greeting">${vm.greeting}</h2>
      <p class="started">${vm.started}</p>
      <ul aria-label=${vm.title}>
        ${vm.names.map((name) => html`<li><x-shelf-row name=${name}></x-shelf-row></li>`)}
      </ul>`;
  }

  renderLoading() {
    return html`<i class="shelf-loading">loading the shelf</i>`;
  }
}

/** A row: its view model is provided by the shelf above, and takes the row's props. */
@container<[], [ShelfRowViewModel]>()
export class ShelfRowView extends ViewElement<ShelfRowViewModel, ShelfRowProps> {
  render(vm: ShelfRowViewModel) {
    return html`<span class="row">${vm.text}</span>`;
  }
}
