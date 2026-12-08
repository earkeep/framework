import type { TodoTitleFieldViewModel as ViewModel } from "./todo_title_field";
import { EditedTodo } from "./edited_todo";

export class TodoTitleFieldViewModel implements ViewModel {
  constructor(private edited: EditedTodo) {}

  get title() {
    return this.edited.title;
  }

  set title(value: string) {
    this.edited.title = value;
  }
}
