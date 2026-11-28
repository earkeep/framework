import type { Props } from "@earkeep/framework";
import type { TodoItemViewModel as ViewModel, TodoItemProps } from "./TodoItem";
import { TodoModel } from "./TodoModel";
import { EditorSelection } from "./EditorSelection";

export class TodoItemViewModel implements ViewModel {
  constructor(
    private props: Props<TodoItemProps>,
    private todos: TodoModel,
    private selection: EditorSelection,
  ) {}

  get title() {
    return this.props.todo.title;
  }

  get done() {
    return this.props.todo.done;
  }

  get tags() {
    return this.props.todo.tags ?? [];
  }

  toggle() {
    this.todos.toggle(this.props.todo.id);
  }

  edit() {
    this.selection.open(this.props.todo.id);
  }
}
