import { ViewElement, container, html, repeat } from "@earkeep/framework";
import type { BenchAppViewModel as Impl } from "./bench_app_view_model";

export interface RowData {
  readonly id: number;
  readonly label: string;
}

export interface BenchAppViewModel {
  readonly rows: readonly RowData[];
  isSelected(id: number): boolean;
  run(): void;
  runLots(): void;
  add(): void;
  update(): void;
  clear(): void;
  swapRows(): void;
  select(id: number): void;
  remove(id: number): void;
}

@container<[typeof Impl], []>()
export class BenchApp extends ViewElement<BenchAppViewModel> {

  render(vm: BenchAppViewModel) {
    return html`<div class="container">
      <div class="jumbotron"><h1>Earkeep</h1><div class="buttons">
        <button type="button" class="btn" id="run" @click=${() => vm.run()}>Create 1,000 rows</button>
        <button type="button" class="btn" id="runlots" @click=${() => vm.runLots()}>Create 10,000 rows</button>
        <button type="button" class="btn" id="add" @click=${() => vm.add()}>Append 1,000 rows</button>
        <button type="button" class="btn" id="update" @click=${() => vm.update()}>Update every 10th row</button>
        <button type="button" class="btn" id="clear" @click=${() => vm.clear()}>Clear</button>
        <button type="button" class="btn" id="swaprows" @click=${() => vm.swapRows()}>Swap Rows</button>
      </div></div>
      <table class="table table-hover table-striped test-data"><tbody>${repeat(
        vm.rows,
        (row) => row.id,
        (row) => html`<tr class=${vm.isSelected(row.id) ? "danger" : ""}>
          <td class="col-md-1">${row.id}</td>
          <td class="col-md-4"><a @click=${() => vm.select(row.id)}>${row.label}</a></td>
          <td class="col-md-1"><a @click=${() => vm.remove(row.id)}><span class="glyphicon glyphicon-remove" aria-hidden="true"></span></a></td>
          <td class="col-md-6"></td>
        </tr>`,
      )}</tbody></table>
    </div>`;
  }
}
