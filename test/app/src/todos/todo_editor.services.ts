import type { TodoModel } from "./todo_model";
import type { EditorSelection } from "./editor_selection";
import { EditedTodo } from "./edited_todo";

/** One per editor, shared by the editor and its fields: the todo the selection holds as the editor opens. */
export const editedTodo = (selection: EditorSelection, todos: TodoModel): EditedTodo => new EditedTodo(selection.editing!, todos);
export { TodoEditorViewModel } from "./todo_editor_view_model";
export { TodoTitleFieldViewModel } from "./todo_title_field_view_model";
