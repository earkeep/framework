import type { Props } from "@earkeep/framework";
import type { TallyRowViewModel as ViewModel, TallyRowProps } from "./tally_row";

export class TallyRowViewModel implements ViewModel {
  count = 0;

  constructor(private props: Props<TallyRowProps>) {}

  bump() {
    this.count += this.props.name.length;
  }
}
