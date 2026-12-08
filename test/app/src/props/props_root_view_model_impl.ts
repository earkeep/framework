import type { Props } from "@earkeep/framework";
import type { PropsRootProps, PropsRootViewModel } from "./props_root";

export class PropsRootViewModelImpl implements PropsRootViewModel {
  constructor(private readonly props: Props<PropsRootProps>) {}

  get label() {
    return this.props.label;
  }
}
