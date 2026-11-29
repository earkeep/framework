import { UIElement, html, unsafeSVG } from "@earkeep/framework";

export interface SvgShapesProps {
  shapes?: string;
}

/** Draws trusted SVG shapes inside its <svg>. */
export class SvgShapes extends UIElement<SvgShapesProps> {
  render({ shapes = "" }: SvgShapesProps) {
    return html`<svg viewBox="0 0 10 10">${unsafeSVG(shapes)}</svg>`;
  }
}
