import { ViewElement, html } from "@earkeep/framework";

/** A host that notes what its DOM says each time a render has committed. */
export interface RenderedHostViewModel {
  readonly text: string;
  /** Read only in `rendered`, which does not track it. */
  readonly aside: string;
  readonly seen: string[];
}

/** `rendered` is handed the ViewModel `render` was. */
export class RenderedHost extends ViewElement<RenderedHostViewModel> {
  render(vm: RenderedHostViewModel) {
    return html`<p>${vm.text}</p>`;
  }

  rendered(vm: RenderedHostViewModel) {
    vm.seen.push(`${this.querySelector("p")?.textContent}${vm.aside}`);
  }
}
