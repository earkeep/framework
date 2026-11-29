import { UIElement, createRef, html } from "@earkeep/framework";

/** Reads its own ref in rendered(): drawn inside another element's
 * template, it must find it set. */
export class RefInRendered extends UIElement {
  readonly box = createRef<HTMLElement>();
  seen: (boolean | null)[] = [];

  protected rendered(): void {
    this.seen.push(this.box.value ? this.box.value.isConnected : null);
  }

  render() {
    return html`<div ref=${this.box}></div>`;
  }
}
