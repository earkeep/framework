import { UIElement, html } from "@earkeep/framework";
import { lifetimeLog, type LifetimeProps } from "./views";

/** A UIElement: `connected(props, signal)`. */
export class LifetimeUi extends UIElement<LifetimeProps> {
  render(props: LifetimeProps) {
    return html`<b>${props.label}</b>`;
  }

  protected connected(props: LifetimeProps, signal: AbortSignal) {
    lifetimeLog.push(`ui connected ${props.label} ${this.querySelector("b")?.textContent}`);
    signal.addEventListener("abort", () => lifetimeLog.push("ui aborted"));
  }
}
