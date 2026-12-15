import { ViewElement, html } from "@earkeep/framework";

export interface RenderedProbeViewModel {
  /** Read by render() outside its template parts. */
  readonly drawn: string;
  /** Read only by rendered(). */
  readonly extra: string;
}

export const renderedLog: string[] = [];

/** Reads one thing in render() and another only in rendered(). */
export class RenderedProbe extends ViewElement<RenderedProbeViewModel> {
  render(vm: RenderedProbeViewModel) {
    const drawn = vm.drawn;
    renderedLog.push(`render ${drawn}`);
    return html`<p>${drawn}</p>`;
  }

  protected rendered(vm: RenderedProbeViewModel) {
    renderedLog.push(`rendered ${vm.extra}`);
  }
}
