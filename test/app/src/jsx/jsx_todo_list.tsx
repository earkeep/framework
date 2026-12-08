import { ViewElement, repeat, createRef } from "@earkeep/framework";
import { JsxTodoItem } from "./jsx_todo_item";

export interface JsxTodoListViewModel {
  readonly items: readonly { id: string; title: string; done: boolean }[];
  readonly remaining: number;
  readonly loading: boolean;
  draft: string;
  add(): void;
}

/** `TodoList` written in JSX: a ref, handlers that are arrow functions, a boolean attribute, a keyed list. */
export class JsxTodoList extends ViewElement<JsxTodoListViewModel> {
  #input = createRef<HTMLInputElement>();

  render(vm: JsxTodoListViewModel) {
    if (vm.loading) return <p class="loading">Loading…</p>;
    return (
      <>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            vm.add();
            this.#input.value?.focus();
          }}
        >
          <input ref={this.#input} value={vm.draft} onInput={(e) => (vm.draft = e.currentTarget.value)} />
          <button disabled={!vm.draft}>Add</button>
        </form>
        <ul>
          {repeat(
            vm.items,
            (t) => t.id,
            (t) => (
              <li>
                <JsxTodoItem todo={t} />
              </li>
            ),
          )}
        </ul>
        <p class="remaining">{vm.remaining} left</p>
      </>
    );
  }
}
