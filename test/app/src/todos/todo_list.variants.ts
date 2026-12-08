import { container, html, repeat } from "@earkeep/framework";
import { TodoList, type TodoListViewModel } from "./todo_list";

/** A proposed version of the list, shown next to its base story. */
@container<[], [TodoListViewModel]>()
export class TodoListCompact extends TodoList {
  render(vm: TodoListViewModel) {
    return html`<ol class="compact">${repeat(
      vm.items,
      (t) => t.id,
      (t) => html`<li>${t.title}</li>`,
    )}</ol>`;
  }
}
