import type { OnStart, OnStop } from "@earkeep/framework";
import type { AliasViewModel, PingSource, SharedSource, SharedViewModel } from "./types.ts";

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

/** One object that outlives every overlay: a constructing function hands the same instance to each overlay that asks. */
const shared = new PingModel();

export const sharedSource = (): SharedSource => shared as SharedSource;

export class SharedViewModelImpl implements SharedViewModel {
  readonly text = "shared";

  constructor(readonly source: SharedSource) {}
}
