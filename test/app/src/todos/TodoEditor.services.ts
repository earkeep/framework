import type { TodoModel } from "./TodoModel";
import type { EditorSelection } from "./EditorSelection";
import { EditedTodo } from "./EditedTodo";

/** One per editor, shared by the editor and its fields: the todo the selection holds as the editor opens. */
export const editedTodo = (selection: EditorSelection, todos: TodoModel): EditedTodo => new EditedTodo(selection.editing!, todos);
export { TodoEditorViewModel } from "./TodoEditorViewModel";
export { TodoTitleFieldViewModel } from "./TodoTitleFieldViewModel";
