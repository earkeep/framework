import { ViewElement, repeat } from "@earkeep/framework";
import { JsxTagChip } from "./jsx_tag_chip";

export interface JsxTodoItemProps {
  todo: { id: string; title: string; done: boolean };
}

export interface JsxTodoItemViewModel {
  readonly title: string;
  readonly done: boolean;
  readonly tags: readonly string[];
  toggle(): void;
  edit(): void;
}

/** `TodoItem` written in JSX: a component tag with a typed prop, a live property, a method as the handler. */
export class JsxTodoItem extends ViewElement<JsxTodoItemViewModel, JsxTodoItemProps> {
  render(vm: JsxTodoItemViewModel) {
    return (
      <>
        <label class={{ done: vm.done }}>
          <input type="checkbox" checked={vm.done} onChange={vm.toggle} />
          <span class="title">{vm.title}</span>
        </label>
        {repeat(
          vm.tags,
          (t) => t,
          (t) => (
            <JsxTagChip label={t} />
          ),
        )}
        <button class="edit" onClick={vm.edit}>
          Edit
        </button>
      </>
    );
  }
}
