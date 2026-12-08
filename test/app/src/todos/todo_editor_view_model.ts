import type { TodoEditorViewModel as ViewModel } from "./todo_editor";
import { EditedTodo } from "./edited_todo";
import { EditorSelection } from "./editor_selection";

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
