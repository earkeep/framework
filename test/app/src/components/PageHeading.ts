import { container, ViewElement, html } from "@earkeep/framework";

export interface PageHeadingProps {
  heading: string;
  level?: number;
}

export interface PageHeadingViewModel {
  readonly subtitle: string;
}

/** Uses its props directly in render(), next to its ViewModel. */
@container<[], [PageHeadingViewModel]>()
export class PageHeading extends ViewElement<PageHeadingViewModel, PageHeadingProps> {
  render(vm: PageHeadingViewModel, props: PageHeadingProps) {
    return html`<h1 data-level=${props.level ?? 1}>${props.heading}</h1><p>${vm.subtitle}</p>`;
  }
}
