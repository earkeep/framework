import type { LifecycleAppViewModel as ViewModel } from "./LifecycleApp";
import { DeltaModel } from "./models";

export class LifecycleAppViewModel implements ViewModel {
  name = "Lifecycle";

  constructor(private delta: DeltaModel) {}
}
