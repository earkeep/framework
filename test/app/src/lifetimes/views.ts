import { ViewElement, html, watch, every, after } from "@earkeep/framework";

export interface LifetimeViewModel {
  readonly title: string;
}

export interface LifetimeProps {
  label: string;
}

export const lifetimeLog: string[] = [];
export const signals: AbortSignal[] = [];

/** Starts work in `connected` with its signal; sees the DOM, the ViewModel and live props. */
export class LifetimeView extends ViewElement<LifetimeViewModel, LifetimeProps> {
  render(vm: LifetimeViewModel, props: LifetimeProps) {
    return html`<p>${vm.title} ${props.label}</p>`;
  }

  protected connected(vm: LifetimeViewModel, props: LifetimeProps, signal: AbortSignal) {
    signals.push(signal);
    lifetimeLog.push(`connected ${vm.title} ${this.querySelector("p")?.textContent}`);
    watch(
      () => props.label,
      (label) => lifetimeLog.push(`label ${label}`),
      { signal },
    );
    every(10, () => lifetimeLog.push("tick"), signal);
    after(10, () => lifetimeLog.push("after"), signal);
    signal.addEventListener("abort", () => lifetimeLog.push("aborted"));
  }

  protected rendered() {
    lifetimeLog.push("rendered");
  }
}

/** A view whose `connected` throws. */
export class LifetimeThrows extends ViewElement<LifetimeViewModel> {
  render(vm: LifetimeViewModel) {
    return html`<p>${vm.title}</p>`;
  }

  protected connected(): void {
    throw new Error("connected failed");
  }
}
