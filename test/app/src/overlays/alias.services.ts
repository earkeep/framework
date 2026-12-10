import type { OnStart, OnStop } from "@earkeep/framework";
import type { AliasViewModel, PingSource } from "./types.ts";

/** Counts how often the container starts it. */
export class PingModel implements OnStart, OnStop {
  static starts = 0;
  static stops = 0;

  start() {
    PingModel.starts++;
  }

  stop() {
    PingModel.stops++;
  }
}

/** A constructing function that returns the instance another service already is: one model under a second token. */
export const pingSource = (model: PingModel): PingSource => model as PingSource;

export class AliasViewModelImpl implements AliasViewModel {
  readonly text = "alias";

  constructor(readonly source: PingSource) {}
}
