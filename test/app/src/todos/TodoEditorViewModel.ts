import type { TodoEditorViewModel as ViewModel } from "./TodoEditor";
import { EditedTodo } from "./EditedTodo";
import { EditorSelection } from "./EditorSelection";

export class TodoEditorViewModel implements ViewModel {
  constructor(
    private edited: EditedTodo,
    private selection: EditorSelection,
  ) {}

  get id() {
    return this.edited.id;
  }

  save() {
    this.edited.save();
    this.selection.close();
  }

  cancel() {
    this.selection.close();
  }
}
