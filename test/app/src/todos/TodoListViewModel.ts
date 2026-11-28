import type { TodoListViewModel as ViewModel } from "./TodoList";
import { TodoModel } from "./TodoModel";

export class TodoListViewModel implements ViewModel {
  draft = "";

  constructor(private todos: TodoModel) {}

  get items() {
    return this.todos.items;
  }

  get loading() {
    return this.todos.loading;
  }

  get remaining() {
    return this.items.filter((t) => !t.done).length;
  }

  add() {
    if (!this.draft.trim()) return;
    this.todos.add(this.draft.trim());
    this.draft = "";
  }
}
