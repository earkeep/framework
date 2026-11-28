import type { TodoTitleFieldViewModel as ViewModel } from "./TodoTitleField";
import { EditedTodo } from "./EditedTodo";

export class TodoTitleFieldViewModel implements ViewModel {
  constructor(private edited: EditedTodo) {}

  get title() {
    return this.edited.title;
  }

  set title(value: string) {
    this.edited.title = value;
  }
}
