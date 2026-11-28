import type { RowData } from "./BenchApp";

export class Row implements RowData {
  constructor(
    readonly id: number,
    public label: string,
  ) {}
}
