import type { WorkTabViewModel as ViewModel } from "./WorkTab";
import { TabInfo, created } from "./types";

export class WorkTabViewModel implements ViewModel {
  constructor(private info: TabInfo) {
    created.workTab++;
  }

  get id() {
    return this.info.id;
  }
}
