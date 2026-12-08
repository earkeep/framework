import { container, ViewElement, html } from "@earkeep/framework";
import type { TodoApi } from "./todos/todo_model";

export interface TodoAppViewModel {
  readonly editing: string | null; // id of the todo open in the editor
}

@container<[typeof import("./todo_app.services.ts")], [TodoApi]>()
export class TodoApp extends ViewElement<TodoAppViewModel> {
  render(vm: TodoAppViewModel) {
    return html`
      <h1>Todos</h1>
      <x-todo-list></x-todo-list>
      ${vm.editing ? html`<x-todo-editor .id=${vm.editing}></x-todo-editor>` : null}
    `;
  }
}
