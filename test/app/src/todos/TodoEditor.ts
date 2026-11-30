import { ViewElement, html } from "@earkeep/framework";
import * as container from "./TodoEditor.container";

export interface TodoEditorProps {
  id: string;
}

export interface TodoEditorViewModel {
  readonly id: string;
  save(): void;
  cancel(): void;
}

export class TodoEditor extends ViewElement<TodoEditorViewModel, TodoEditorProps> {
  static container = container; // one container per editor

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
