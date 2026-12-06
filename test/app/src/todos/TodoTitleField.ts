import { container, ViewElement, html } from "@earkeep/framework";

export interface TodoTitleFieldViewModel {
  title: string;
}

@container<[], [TodoTitleFieldViewModel]>()
export class TodoTitleField extends ViewElement<TodoTitleFieldViewModel> {
  render(vm: TodoTitleFieldViewModel) {
    return html`<input name="title" .value=${vm.title} @input=${(e: Event) => (vm.title = (e.target as HTMLInputElement).value)}>`;
  }
}
