import { ViewElement, container, html, repeat, spread } from "@earkeep/framework";
import type { ItemsAppViewModel as Impl } from "./items_app_view_model";
import type { ItemsModel } from "./items_model";

export interface Item {
  id: string;
  title: string;
  done: boolean;
}

export interface ItemsAppViewModel {
  readonly items: Item[];
  readonly loading: boolean;
  readonly note: string;
  readonly user: string;
  /** Read from the page's location as it draws. */
  readonly path: string;
  toggle(id: string): void;
}

@container<[typeof Impl, typeof ItemsModel], []>()
export class ItemsApp extends ViewElement<ItemsAppViewModel> {
  render(vm: ItemsAppViewModel) {
    const cls = ["path", { loading: vm.loading }];
    const style = { fontSize: "12px" };
    return html`<h1>Items of ${vm.user}</h1>
      <p class=${cls} style=${style} ${spread({ "data-user": vm.user })}>${vm.loading ? "" : vm.path}</p>
      ${
        vm.loading
          ? html`<p>Loading…</p>`
          : html`<ul>
              ${repeat(
                vm.items,
                (i) => i.id,
                (i) => html`<li class=${i.done ? "done" : "open"}><button @click=${() => vm.toggle(i.id)}>${i.title}</button></li>`,
              )}
            </ul>`
      }
      <x-pill label=${vm.note} data-kind="note"></x-pill>
      <x-late-badge></x-late-badge>
      <x-clock-face></x-clock-face>`;
  }
}
