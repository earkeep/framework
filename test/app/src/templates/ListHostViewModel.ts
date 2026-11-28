import type { ListHostViewModel as ViewModel, ListRow } from "./ListHost";

export class ListHostViewModel implements ViewModel {
  rows: ListRow[] = [];
  selected = 0;
  title = "";
}
