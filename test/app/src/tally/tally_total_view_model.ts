import type { TallyTotalViewModel as ViewModel } from "./tally_total";

export class TallyTotalViewModel implements ViewModel {
  clicks = 0;

  click() {
    this.clicks++;
  }
}
