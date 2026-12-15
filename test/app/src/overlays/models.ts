import type { Lazy, OnStart, OnStop, Props, Started } from "@earkeep/framework";
import type { Backend, Greeter, ShelfOptions, ShelfRowProps, ShelfRowViewModel, ShelfViewModel } from "./types.ts";

/** Needs the app's backend, loads in start(), and logs what it did (a test reads it). */
export class NamesModel implements OnStart, OnStop {
  static log: string[] = [];
  names: string[] = [];

  constructor(private readonly backend: Backend) {}

  async start() {
    NamesModel.log.push("names start");
    this.names = await this.backend.load();
  }

  stop() {
    NamesModel.log.push("names stop");
  }
}

export class ShelfViewModelImpl implements ShelfViewModel, OnStart, OnStop {
  started = "no";

  constructor(
    private readonly model: NamesModel,
    private readonly greeter: Greeter,
    private readonly options: ShelfOptions,
    private readonly later: Lazy<NamesModel>,
    private readonly ready: Started<NamesModel>,
  ) {}

  get names() {
    return this.model.names;
  }

  get greeting() {
    return this.greeter.greet("shelf");
  }

  get title() {
    return this.options.title;
  }

  async start() {
    NamesModel.log.push("shelf start");
    await this.ready.started;
    this.started = this.later.get() === this.ready.instance && this.model.names.length > 0 ? "yes" : "mismatch";
  }

  stop() {
    NamesModel.log.push("shelf stop");
  }
}

/** Takes the props of the view that provides it: one for each row. */
export class ShelfRowViewModelImpl implements ShelfRowViewModel {
  constructor(
    private readonly props: Props<ShelfRowProps>,
    private readonly greeter: Greeter,
  ) {}

  get text() {
    return this.greeter.greet(this.props.name);
  }
}

/** Made when the shelf is ready, though nothing asks for it. */
export class ShelfTicker implements OnStart {
  static eager = true;
  static ticks = 0;

  start() {
    ShelfTicker.ticks++;
  }
}

/** A stand-in with a need of its own: what a test builds in place of a constructing function. */
export class LoudGreeter implements Greeter {
  constructor(private readonly model: NamesModel) {}

  greet(name: string) {
    return `HEY ${name} of ${this.model.names.length}`;
  }
}
