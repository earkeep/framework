import type { EffectsAppViewModel as ViewModel } from "./EffectsApp";
import { WatcherModel } from "./models";

export class EffectsAppViewModel implements ViewModel {
  name = "Effects";

  constructor(private watcher: WatcherModel) {}
}
