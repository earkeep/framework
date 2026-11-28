import { ViewElement, html } from "@earkeep/framework";
import * as container from "./WorkTab.container";

export interface WorkTabProps {
  tabId: string;
}

export interface WorkTabViewModel {
  readonly id: string;
}

export class WorkTab extends ViewElement<WorkTabViewModel, WorkTabProps> {
  static container = container;

  render() {
    return html``;
  }
}
