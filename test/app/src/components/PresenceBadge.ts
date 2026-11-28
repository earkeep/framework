import { ViewElement, html } from "@earkeep/framework";

export interface PresenceBadgeViewModel {
  readonly online: boolean;
}

export class PresenceBadge extends ViewElement<PresenceBadgeViewModel> {
  render(vm: PresenceBadgeViewModel) {
    return html`<i>${vm.online ? "online" : "offline"}</i>`;
  }
}
