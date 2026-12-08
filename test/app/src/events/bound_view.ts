import { ViewElement, container, html } from "@earkeep/framework";

export interface BoundViewViewModel {
  save(event: Event): void;
  readonly missing: { deeper: { save(event: Event): void } };
  readonly nested: { save(event: Event): void } | null;
  readonly keyed: Record<string, ((event: Event) => void) | undefined>;
}

@container<[], [BoundViewViewModel]>()
export class BoundView extends ViewElement<BoundViewViewModel> {
  log: string[] = [];
  key = "save";
  handleClick(event: Event) {
    this.log.push(`view:${event.type}:${this instanceof BoundView}`);
  }
  #priv(event: Event) {
    this.log.push(`private:${event.type}`);
  }
  listener = { handleEvent: (e: Event) => void this.log.push(`object:${e.type}`) };
  render(vm: BoundViewViewModel) {
    return html`
      <button class="own" @click=${this.handleClick}></button>
      <button class="vm" @click=${vm.save}></button>
      <button class="private" @click=${this.#priv}></button>
      <button class="optional" @click=${vm.nested?.save}></button>
      <button class="keyed" @click=${vm.keyed[this.key]}></button>
      <button class="object" @click=${this.listener}></button>
      <button class="missing" @click=${vm.keyed.nothing}></button>
      <button class="deep" @click=${vm.missing.deeper.save}></button>
      <button class="nonnull" @click=${vm.nested!.save}></button>
      <button class="cast" @click=${(vm.nested as { save(event: Event): void }).save}></button>
    `;
  }
}
