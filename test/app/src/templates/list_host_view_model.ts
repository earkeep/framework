import type { ListHostViewModel as ViewModel, ListRow } from "./list_host";

export class ListHostViewModel implements ViewModel {
  rows: ListRow[] = [];
  selected = 0;
  title = "";
}
