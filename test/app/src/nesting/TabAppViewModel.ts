import type { TabAppViewModel as ViewModel } from "./TabApp";
import { OuterModel } from "./types";

export class TabAppViewModel implements ViewModel {
  title = "tabs";
  constructor(private outer: OuterModel) {}
}
