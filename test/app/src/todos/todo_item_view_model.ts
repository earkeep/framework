import type { Props } from "@earkeep/framework";
import type { TodoItemViewModel as ViewModel, TodoItemProps } from "./todo_item";
import { TodoModel } from "./todo_model";
import { EditorSelection } from "./editor_selection";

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
