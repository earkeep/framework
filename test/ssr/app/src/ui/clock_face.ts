import { UIElement, html } from "@earkeep/framework";

/** State every page shares: one module, loaded once per server. */
export class Clock {
  now = 0;
}

export const clock = new Clock();

/** Draws the shared clock and its own page's location: a change to the clock redraws every page at once. */
export class ClockFace extends UIElement {
  render() {
    return html`<i>${`${clock.now} at ${location.pathname}`}</i>`;
  }
}
