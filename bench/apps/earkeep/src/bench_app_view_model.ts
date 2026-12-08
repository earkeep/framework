import { selector } from "@earkeep/framework";
import type { BenchAppViewModel as ViewModel } from "./bench_app";
import { Row } from "./row";
// @ts-ignore: plain JavaScript shared by every app
import { buildLabels } from "../../../shared/data.js";

const build = (count: number) => (buildLabels(count) as { id: number; label: string }[]).map((d) => new Row(d.id, d.label));

export class BenchAppViewModel implements ViewModel {
  rows: Row[] = [];
  selected = 0;
  /** Selecting a row notifies only the rows asking about the previous and the new id. */
  readonly isSelected = selector(() => this.selected);

  run() {
    this.rows = build(1000);
    this.selected = 0;
  }

  runLots() {
    this.rows = build(10000);
    this.selected = 0;
  }

  add() {
    this.rows.push(...build(1000));
  }

  update() {
    const rows = this.rows;
    for (let i = 0; i < rows.length; i += 10) rows[i].label += " !!!";
  }

  clear() {
    this.rows = [];
    this.selected = 0;
  }

  swapRows() {
    const rows = this.rows;
    if (rows.length > 998) {
      const a = rows[1];
      rows[1] = rows[998];
      rows[998] = a;
    }
  }

  select(id: number) {
    this.selected = id;
  }

  remove(id: number) {
    const rows = this.rows;
    rows.splice(rows.findIndex((r) => r.id === id), 1);
  }
}
