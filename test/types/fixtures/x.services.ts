import type { Backend, Model } from "../types.ts";

export class XModel implements Model {
  constructor(readonly backend: Backend) {}
  name = "x";
}
export const makeBackend = (): Backend => ({ call: () => 1 });
