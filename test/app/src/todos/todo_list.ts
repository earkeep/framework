import { container, ViewElement, html, repeat, createRef } from "@earkeep/framework";
import type { TodoItemViewModel } from "./todo_item";
import type { Todo } from "./todo_model";

export interface TodoListViewModel {
  readonly items: readonly Todo[];
  readonly remaining: number;
  readonly loading: boolean;
  draft: string; // writable: the view binds the input to it
  add(): void;
}

@container<[], [TodoListViewModel, TodoItemViewModel]>()
export class TodoList extends ViewElement<TodoListViewModel> {
  #input = createRef<HTMLInputElement>();

  render(vm: TodoListViewModel) {
    if (vm.loading) return html`<p class="loading">Loading…</p>`;
    return html`
      <form @submit=${(e: Event) => {
        e.preventDefault();
        vm.add();
        this.#input.value?.focus();
      }}>
        <input ref=${this.#input} .value=${vm.draft} @input=${(e: Event) => (vm.draft = (e.target as HTMLInputElement).value)}>
        <button ?disabled=${!vm.draft}>Add</button>
      </form>
      <ul>
        ${repeat(
          vm.items,
          (t) => t.id,
          (t) => html`
          <li><x-todo-item .todo=${t}></x-todo-item></li>
        `,
        )}
      </ul>
      <p class="remaining">${vm.remaining} left</p>
    `;
  }
}
