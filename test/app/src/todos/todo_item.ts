import { container, ViewElement, html, classMap, repeat } from "@earkeep/framework";
import type { Todo } from "./todo_model";

export interface TodoItemProps {
  todo: Todo;
}

export interface TodoItemViewModel {
  readonly title: string;
  readonly done: boolean;
  readonly tags: readonly string[];
  toggle(): void;
  edit(): void;
}

@container<[], [TodoItemViewModel]>()
export class TodoItem extends ViewElement<TodoItemViewModel, TodoItemProps> {
  render(vm: TodoItemViewModel) {
    return html`
      <label class=${classMap({ done: vm.done })}>
        <input type="checkbox" .checked=${vm.done} @change=${() => vm.toggle()}>
        <span class="title">${vm.title}</span>
      </label>
      ${repeat(
        vm.tags,
        (t) => t,
        (t) => html`<x-tag-chip .label=${t}></x-tag-chip>`,
      )}
      <button class="edit" @click=${() => vm.edit()}>Edit</button>
    `;
  }
}
