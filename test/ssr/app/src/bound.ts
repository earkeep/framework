import { UIElement, ViewElement, html, repeat } from "@earkeep/framework";

export interface BoundFormViewModel {
  text: string;
  area: string;
  amount: number | null;
  day: Date | null;
  flag: boolean;
  days: string[];
  kind: string;
  mode: string;
  readonly options: readonly string[];
  tags: string[];
  open: boolean;
  name: string;
}

/** An element of the project bound through its `value` prop and its `input` event, whose detail is the new value. */
export class BindField extends UIElement<{ value: string }, { input: string }> {
  render({ value }: { value: string }) {
    return html`<input class="inner" .value=${value} />`;
  }
}

/** Every native row of `bind`: the server draws what the client would read. */
export class BoundForm extends ViewElement<BoundFormViewModel> {
  render(vm: BoundFormViewModel) {
    return html`
      <input id="text" bind=${vm.text} />
      <textarea id="area" bind=${vm.area}></textarea>
      <input id="amount" type="number" bind=${vm.amount} />
      <input id="day" type="date" bind=${vm.day} />
      <input id="time" type="time" bind=${vm.day} />
      <input id="month" type="month" bind=${vm.day} />
      <input id="week" type="week" bind=${vm.day} />
      <input id="flag" type="checkbox" bind=${vm.flag} />
      <input id="mon" type="checkbox" value="mon" bind=${vm.days} />
      <input id="daily" type="radio" value="daily" bind=${vm.kind} />
      <select id="mode" bind=${vm.mode}>
        ${repeat(
          vm.options,
          (o) => o,
          (o) => html`<option value=${o}>${o}</option>`,
        )}
      </select>
      <select id="tags" multiple bind=${vm.tags}>
        <option value="x">x</option>
        <option>y</option>
      </select>
      <details id="more" bind=${vm.open}></details>
      <x-bind-field id="field" bind=${vm.name}></x-bind-field>
    `;
  }
}
