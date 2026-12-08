import type { RowData } from "./bench_app";

export class Row implements RowData {
  constructor(
    readonly id: number,
    public label: string,
  ) {}
}
