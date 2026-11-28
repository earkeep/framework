import type { CounterPanelViewModel as ViewModel } from "./CounterPanel";
import { Counter } from "../reactivity/Counter";

export class CounterPanelViewModel implements ViewModel {
  constructor(private counter: Counter) {}

  get count() {
    return this.counter.count;
  }

  get doubled() {
    return this.counter.doubled;
  }

  increment() {
    this.counter.increment();
  }
}
