import type { FailingAppViewModel as ViewModel } from "./FailingApp";
import { DownstreamModel } from "./models";

export class FailingAppViewModel implements ViewModel {
  name = "Failing";

  constructor(private downstream: DownstreamModel) {}
}
