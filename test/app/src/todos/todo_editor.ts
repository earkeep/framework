import { container, ViewElement, html } from "@earkeep/framework";
import type { EditorSelection } from "./editor_selection";
import type { TodoModel } from "./todo_model";

export interface TodoEditorProps {
  id: string;
}

export interface TodoEditorViewModel {
  readonly id: string;
  save(): void;
  cancel(): void;
}

/** One set of services per editor: the todo it edits, and the view models of its fields. */
@container<[typeof import("./todo_editor.services.ts")], [TodoModel, EditorSelection]>()
export class TodoEditor extends ViewElement<TodoEditorViewModel, TodoEditorProps> {
  render(vm: TodoEditorViewModel) {
    return html`
      <form data-id=${vm.id} @submit=${(e: Event) => {
        e.preventDefault();
        vm.save();
      }}>
        <x-todo-title-field></x-todo-title-field>
        <button class="save">Save</button>
        <button class="cancel" type="button" @click=${() => vm.cancel()}>Cancel</button>
      </form>
    `;
  }
}
