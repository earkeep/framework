import type { TodoModel } from "./todo_model";

export class EditedTodo {
  title: string;

  constructor(
    readonly id: string,
    private todos: TodoModel,
  ) {
    this.title = todos.items.find((t) => t.id === id)?.title ?? "";
  }

  save() {
    this.todos.rename(this.id, this.title);
  }
}
