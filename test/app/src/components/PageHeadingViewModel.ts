import type { Props } from "@earkeep/framework";
import type { PageHeadingViewModel as ViewModel, PageHeadingProps } from "./PageHeading";

export class PageHeadingViewModel implements ViewModel {
  constructor(private props: Props<PageHeadingProps>) {}

  get subtitle() {
    return `about ${this.props.heading.toLowerCase()}`;
  }
}
