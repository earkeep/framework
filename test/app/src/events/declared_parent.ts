import { UIElement, html } from "@earkeep/framework";
import { DeclaredPicker } from "./declared_events";

void DeclaredPicker;

/** Draws a `DeclaredPicker` in an `html` template and records what it hears. */
export class DeclaredParent extends UIElement {
  log: string[] = [];

  onBack(e: CustomEvent<null>) {
    this.log.push(`back:${e.detail}`);
  }

  render() {
    return html`<x-declared-picker
      label="go"
      @pick=${(e: CustomEvent<string>) => this.log.push(`pick:${e.detail}`)}
      @back=${this.onBack}
      @click=${(e: MouseEvent) => this.log.push(`click:${e.type}`)}
    ></x-declared-picker>`;
  }
}
