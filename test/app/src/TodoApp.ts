import { ViewElement, html } from "@earkeep/framework";
import * as container from "./TodoApp.container";

export interface TodoAppViewModel {
  readonly editing: string | null; // id of the todo open in the editor
}

export class TodoApp extends ViewElement<TodoAppViewModel> {
  static container = container;

  render(vm: TodoAppViewModel) {
    return html`
      <h1>Todos</h1>
      <x-todo-list></x-todo-list>
      ${vm.editing ? html`<x-todo-editor .id=${vm.editing}></x-todo-editor>` : null}
    `;
  }
}
