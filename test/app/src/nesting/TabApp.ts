import { ViewElement, html } from "@earkeep/framework";
import * as container from "./TabApp.container";

export interface TabAppViewModel {
  readonly title: string;
}

export class TabApp extends ViewElement<TabAppViewModel> {
  static container = container;

  render() {
    return html``;
  }
}
