import type { Props } from "@earkeep/framework";
import type { TodoEditorProps } from "./TodoEditor";
import { TodoModel } from "./TodoModel";
import { EditedTodo } from "./EditedTodo";

export const editedTodo = (props: Props<TodoEditorProps>, todos: TodoModel): EditedTodo =>
  new EditedTodo(props.id, todos);
