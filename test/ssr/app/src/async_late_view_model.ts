import type { AsyncLateViewModel as ViewModel } from "./async_late";

export class AsyncLateViewModel implements ViewModel {
  label = "built";
  count = 0;
  inc() {
    this.count++;
  }
}
