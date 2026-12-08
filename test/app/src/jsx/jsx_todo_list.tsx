import { ViewElement, repeat, createRef } from "@earkeep/framework";
import { JsxTodoItem } from "./jsx_todo_item";

export interface JsxTodoListViewModel {
  readonly items: readonly { id: string; title: string; done: boolean }[];
  readonly remaining: number;
  readonly loading: boolean;
  draft: string;
  add(): void;
}

/** `TodoList` written in JSX: a ref, handlers that are arrow functions, a boolean attribute written bool:, a keyed list. */
export class JsxTodoList extends ViewElement<JsxTodoListViewModel> {
  #input = createRef<HTMLInputElement>();

  render(vm: JsxTodoListViewModel) {
    if (vm.loading) return <p class="loading">Loading…</p>;
    return (
      <>
        <form
          on:submit={(e) => {
            e.preventDefault();
            vm.add();
            this.#input.value?.focus();
          }}
        >
          <input ref={this.#input} prop:value={vm.draft} on:input={(e) => (vm.draft = e.currentTarget.value)} />
          <button bool:disabled={!vm.draft}>Add</button>
        </form>
        <ul>
          {repeat(
            vm.items,
            (t) => t.id,
            (t) => (
              <li>
                <JsxTodoItem prop:todo={t} />
              </li>
            ),
          )}
        </ul>
        <p class="remaining">{vm.remaining} left</p>
      </>
    );
  }
}
