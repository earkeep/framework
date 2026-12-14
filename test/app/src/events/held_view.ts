import { UIElement, ViewElement, container, html } from "@earkeep/framework";

export interface HeldViewViewModel {
  readonly name: string;
  rename(name: string): void;
}

export interface HeldViewProps {
  suffix?: string;
}

/** A view whose methods reach its ViewModel and props through the element, with no field of its own. */
@container<[], [HeldViewViewModel]>()
export class HeldView extends ViewElement<HeldViewViewModel, HeldViewProps> {
  render(vm: HeldViewViewModel) {
    // (A project without the framework's types, a copy of this app in a test, cannot see that the methods below read this.vm.)
    void vm.rename;
    return html`<button class="rename" @click=${this.renamed}>${vm.name}</button>`;
  }
  renamed(event: Event) {
    this.vm.rename(`${this.vm.name}:${event.type}${this.props.suffix ?? ""}`);
  }
  /** Public, called from outside, may come before the ViewModel is there. */
  current() {
    return this.isSetUp ? this.vm.name : null;
  }
  early() {
    return this.vm.name;
  }
}

export interface PropsOnlyProps {
  label?: string;
}

export class PropsOnly extends UIElement<PropsOnlyProps> {
  seen = "";
  render() {
    return html`<button class="go" @click=${this.go}>${this.props.label}</button>`;
  }
  go() {
    this.seen = this.props.label ?? "";
  }
}
