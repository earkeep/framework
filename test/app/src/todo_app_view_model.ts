import type { TodoAppViewModel as ViewModel } from "./todo_app";
import { EditorSelection } from "./todos/editor_selection";

export class TodoAppViewModel implements ViewModel {
  constructor(private selection: EditorSelection) {}

  get editing() {
    return this.selection.editing;
  }
}
