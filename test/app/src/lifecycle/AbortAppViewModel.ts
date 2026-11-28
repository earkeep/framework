import type { AbortAppViewModel as ViewModel } from "./AbortApp";
import { SlowModel } from "./models";

export class AbortAppViewModel implements ViewModel {
  name = "Abort";

  constructor(private slow: SlowModel) {}
}
