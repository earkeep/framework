import { container, ViewElement, html } from "@earkeep/framework";
import type { TestRootViewModel as Impl } from "./test_root_view_model";

/** An empty root with its own services: tests append elements into it. */
export interface TestRootViewModel {
  readonly ready: boolean;
}

@container<[typeof Impl, typeof import("../components/components.services.ts")], []>()
export class TestRoot extends ViewElement<TestRootViewModel> {
  render() {
    return html``;
  }
}
