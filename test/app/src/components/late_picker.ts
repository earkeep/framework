import { UIElement, html } from "@earkeep/framework";

/** An element whose inputs are plain accessors, not props (as a select's
 * `options` and `value` are), loaded only after a host has set them. */
export class LatePicker extends UIElement {
  list: string[] = [];
  chosen = "";

  get options(): readonly string[] {
    return this.list;
  }
  set options(options: readonly string[]) {
    this.list = [...options];
    if (!this.list.includes(this.chosen)) this.chosen = this.list[0] ?? "";
  }
  get value(): string {
    return this.chosen;
  }
  set value(v: string) {
    if (this.list.includes(v)) this.chosen = v;
  }

  render() {
    return html`<span class="chosen">${this.chosen}</span><ul>${this.list.map((o) => html`<li>${o}</li>`)}</ul>`;
  }
}
