import { ViewElement, container, html } from "@earkeep/framework";
import type { SharedViewModel } from "./types.ts";

@container<[typeof import("./alias.services.ts")], []>()
export class SharedView extends ViewElement<SharedViewModel> {
  render(vm: SharedViewModel) {
    return html`<b class="shared">${vm.text}</b>`;
  }
}
