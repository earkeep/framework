import type { TodoAppViewModel as ViewModel } from "./TodoApp";
import { EditorSelection } from "./todos/EditorSelection";

export class TodoAppViewModel implements ViewModel {
  constructor(private selection: EditorSelection) {}

  get editing() {
    return this.selection.editing;
  }
}
