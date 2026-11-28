import { ViewElement, html, repeat } from "@earkeep/framework";

/** Counts calls, without being observable. */
export const listHostStats = { renders: 0, rows: 0, indexedRows: 0 };

export interface ListRow {
  readonly id: number;
  label: string;
}

export interface ListHostViewModel {
  readonly rows: ListRow[];
  readonly selected: number;
  readonly title: string;
}

/** A compiled template with a keyed list, like the benchmark table: used to test fine-grained updates. */
export class ListHost extends ViewElement<ListHostViewModel> {
  render(vm: ListHostViewModel) {
    listHostStats.renders++;
    // A local value: the compiler passes it as is, next to the thunks for the rest.
    const kind = "list";
    return html`<h2 data-kind=${kind}>${vm.title}</h2>
      <ul class="rows">${repeat(vm.rows, (row) => row.id, (row) => {
        listHostStats.rows++;
        return html`<li class=${vm.selected === row.id ? "selected" : ""}>${row.label}</li>`;
      })}</ul>
      <ol class="indexed">${repeat(vm.rows, (row) => row.id, (row, i) => {
        listHostStats.indexedRows++;
        return html`<li>${i}: ${row.label}</li>`;
      })}</ol>`;
  }
}
