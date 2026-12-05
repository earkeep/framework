import type { OnStart } from "@earkeep/framework";
import type { ColdViewModel } from "./types.ts";
import { NamesModel } from "./models.ts";

/** In a services file of its own, loaded once and never before the view connects. */
export class ColdViewModelImpl implements ColdViewModel, OnStart {
  readonly text: string = "cold";

  start() {
    NamesModel.log.push("cold start");
  }
}
