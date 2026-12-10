import { ViewElement, container, html } from "@earkeep/framework";
import type { AliasViewModel } from "./types.ts";

@container<[typeof import("./alias.services.ts")], []>()
export class AliasView extends ViewElement<AliasViewModel> {
  render(vm: AliasViewModel) {
    return html`<b class="alias">${vm.text}</b>`;
  }
}
