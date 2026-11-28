import { ViewElement, html } from "@earkeep/framework";
import * as container from "./TestRoot.container";

/** An empty root with a container: tests append elements into it. */
export interface TestRootViewModel {
  readonly ready: boolean;
}

export class TestRoot extends ViewElement<TestRootViewModel> {
  static container = container;

  render() {
    return html``;
  }
}
