import { ViewElement, html } from "@earkeep/framework";

/** A host that notes what its DOM says each time a render has committed. */
export interface RenderedHostViewModel {
  text: string;
  /** Read only in `rendered`, which does not track it. */
  aside: string;
  seen: string[];
}

export class RenderedHost extends ViewElement<RenderedHostViewModel> {
  #vm: RenderedHostViewModel | null = null;

  render(vm: RenderedHostViewModel) {
    this.#vm = vm;
    return html`<p>${vm.text}</p>`;
  }

  rendered() {
    const vm = this.#vm!;
    vm.seen.push(`${this.querySelector("p")?.textContent}${vm.aside}`);
  }
}
