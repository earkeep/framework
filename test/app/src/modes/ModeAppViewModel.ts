import type { ModeAppViewModel as ViewModel } from "./ModeApp";
import type { Greeting, Farewell } from "./types";

export class ModeAppViewModel implements ViewModel {
  constructor(
    private greeting: Greeting,
    private farewell: Farewell,
  ) {}

  get message() {
    return `${this.greeting.text}, ${this.farewell.text}`;
  }
}
