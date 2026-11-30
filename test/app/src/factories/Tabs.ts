import type { Props } from "@earkeep/framework";
import type { Factory } from "@earkeep/framework/di";
import { Counter } from "../reactivity/Counter";

export interface TabStateProps {
  title: string;
}

export class TabState {
  closed = false;

  constructor(
    private props: Props<TabStateProps>,
    readonly counter: Counter,
  ) {}

  get title() {
    return this.props.title;
  }
}

export class TabsModel {
  tabs: TabState[] = [];

  constructor(private factory: Factory<TabState, TabStateProps>) {}

  open(title: string) {
    const tab = this.factory.create({ title });
    this.tabs.push(tab);
    return tab;
  }
}
