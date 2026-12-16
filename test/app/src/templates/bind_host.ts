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

/** An element with a shadow root that lets the native `input` of its inner field through, and sends its own when it is done. */
export class BindShadowField extends UIElement<{ value: string }, { input: string }> {
  static shadow = true;

  render({ value }: { value: string }) {
    return html`<input class="inner" .value=${value} @change=${this.done} />`;
  }

  protected done(e: Event) {
    this.emit("input", (e.currentTarget as HTMLInputElement).value);
  }
}

/** An element with a shadow root that holds another element of the project: that one's `input` crosses the boundary too. */
export class BindShadowWrap extends UIElement<{ value: string }, { input: string }> {
  static shadow = true;

  render({ value }: { value: string }) {
    return html`<x-bind-field .value=${value}></x-bind-field>`;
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
  nick: string;
  wrapped: string;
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
      <select id="late" multiple bind=${vm.tags}>
        ${repeat(
          vm.options,
          (o) => o,
          (o) => html`<option value=${o}>${o}</option>`,
        )}
      </select>
      <x-bind-field id="field" bind=${vm.name}></x-bind-field>
      <x-bind-shadow-field id="shadow" bind=${vm.nick}></x-bind-shadow-field>
      <x-bind-shadow-wrap id="wrap" bind=${vm.wrapped}></x-bind-shadow-wrap>
    `;
  }
}

/** A text field bound to the model's value, with nothing else: what a resumed host's drawing is adopted into. */
export class BindTyped extends UIElement {
  readonly model = { text: "model" };

  render() {
    return html`<input id="text" bind=${this.model.text} />`;
  }
}
