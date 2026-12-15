import { UIElement, ViewElement, html, repeat } from "@earkeep/framework";

/** An element bound through its `value` prop and its `input` event, whose detail is the new value. */
export class BindField extends UIElement<{ value: string }, { input: string }> {
  render({ value }: { value: string }) {
    return html`<input class="inner" .value=${value} @input=${this.typed} />`;
  }

  protected typed(e: Event) {
    // The element's own event replaces the native one at its host.
    e.stopPropagation();
    this.emit("input", (e.currentTarget as HTMLInputElement).value);
  }
}

/** The rows `bind` has, each on its own state: what the tests draw and drive. */
export interface BindHostViewModel {
  text: string;
  area: string;
  amount: number | null;
  level: number;
  day: Date | null;
  clock: string;
  flag: boolean;
  days: string[];
  picks: Set<string>;
  kind: string;
  mode: string;
  readonly options: readonly string[];
  tags: string[];
  open: boolean;
  name: string;
  typed(): void;
}

export class BindHost extends ViewElement<BindHostViewModel> {
  render(vm: BindHostViewModel) {
    return html`
      <input id="text" bind=${vm.text} @input=${vm.typed} />
      <textarea id="area" bind=${vm.area}></textarea>
      <input id="amount" type="number" bind=${vm.amount} />
      <input id="level" type="range" bind=${vm.level} />
      <input id="day" type="date" bind=${vm.day} />
      <input id="clock" type="time" bind=${vm.clock} />
      <input id="flag" type="checkbox" bind=${vm.flag} />
      <input id="mon" type="checkbox" value="mon" bind=${vm.days} />
      <input id="tue" type="checkbox" value="tue" bind=${vm.days} />
      <input id="a" type="checkbox" value="a" bind=${vm.picks} />
      <input id="daily" type="radio" value="daily" bind=${vm.kind} />
      <input id="weekly" type="radio" value="weekly" bind=${vm.kind} />
      <select id="mode" bind=${vm.mode}>
        ${repeat(
          vm.options,
          (o) => o,
          (o) => html`<option value=${o}>${o}</option>`,
        )}
      </select>
      <select id="tags" multiple bind=${vm.tags}>
        <option value="x">x</option>
        <option value="y">y</option>
        <option value="z">z</option>
      </select>
      <details id="more" bind=${vm.open}><summary>more</summary>body</details>
      <x-bind-field id="field" bind=${vm.name}></x-bind-field>
    `;
  }
}
