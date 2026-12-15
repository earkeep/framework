import { watch, flush } from "@earkeep/framework";
import type { Dispose, Factory, Lazy, OnConnect, OnDisconnect, OnStart, OnStop, Props, Started } from "@earkeep/framework";
import type {
  CycleViewModel,
  GuardedViewModel,
  LazyViewModel,
  OrderViewModel,
  Pinger,
  ProbeProps,
  ProbeViewModel,
  QuietViewModel,
  SignalViewModel,
  WatchViewModel,
} from "./types.ts";

/** What the fixtures of the rule tests did, in order (a test reads and clears it). */
export const ruleLog: string[] = [];

/** Loads for as long as nothing aborts it, as a `fetch` does: only the signal ends it. */
export class Loader implements OnStart, OnStop {
  data = "none";
  private signal?: AbortSignal;

  stop() {
    ruleLog.push(`stop, aborted=${this.signal?.aborted}`);
  }

  async start(signal: AbortSignal) {
    this.signal = signal;
    ruleLog.push(`load begins, aborted=${signal.aborted}`);
    try {
      await new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    } catch {
      ruleLog.push(`load cancelled, aborted=${signal.aborted}`);
      return;
    }
    this.data = "loaded";
  }
}

/** Its start() fails. */
export class Flaky implements OnStart {
  start() {
    throw new Error("flaky failed");
  }
}

/** Needs the loader, and waits for the failing service through Started. */
export class GuardedViewModelImpl implements GuardedViewModel, OnStart {
  state = "waiting";

  constructor(
    private readonly loader: Loader,
    private readonly flaky: Started<Flaky>,
  ) {}

  get data() {
    return this.loader.data;
  }

  async start() {
    try {
      await this.flaky.started;
      this.state = "flaky started";
    } catch (error) {
      this.state = `flaky rejected: ${(error as Error).message}`;
    }
  }
}

/** Takes the signal of connected(). */
export class SignalViewModelImpl implements SignalViewModel, OnConnect, OnDisconnect {
  online = false;

  connected(signal: AbortSignal) {
    this.online = true;
    ruleLog.push(`connected, aborted=${signal.aborted}`);
    signal.addEventListener("abort", () => ruleLog.push("abort listener"));
    this.signal = signal;
  }

  disconnected() {
    this.online = false;
    ruleLog.push(`disconnected, aborted=${this.signal?.aborted}`);
  }

  private signal?: AbortSignal;
}

/** Takes the props of the element it is built for, and logs each time it is built. */
export class ProbeViewModelImpl implements ProbeViewModel {
  constructor(private readonly props: Props<ProbeProps>) {
    ruleLog.push(`built for ${props.label}`);
  }

  get shown() {
    return `shows ${this.props.label}`;
  }
}

/** Declares connected() without the parameter. */
export class QuietViewModelImpl implements QuietViewModel, OnConnect, OnDisconnect {
  online = false;

  connected() {
    this.online = true;
    ruleLog.push("quiet connected");
  }

  disconnected() {
    this.online = false;
    ruleLog.push("quiet disconnected");
  }
}

/** A class with a readonly primitive, a readonly object and a field that changes. */
export class Fixed {
  readonly id = 7;
  readonly tags = ["a"];
  name = "first";
}

/** Two services that need each other. */
export class Ping implements Pinger {
  constructor(readonly pong: Pong) {}
}

export class Pong {
  constructor(readonly ping: Pinger) {}
}

export class CycleViewModelImpl implements CycleViewModel {
  constructor(private readonly ping: Ping) {}

  get text() {
    return String(this.ping);
  }
}

/** Watches in the synchronous part of start(), and again after its first await. */
export class Watching implements OnStart, OnStop {
  n = 0;
  private late?: Dispose;

  async start() {
    watch(
      () => this.n,
      (n) => ruleLog.push(`sync watch ${n}`),
    );
    await Promise.resolve();
    this.late = watch(
      () => this.n,
      (n) => ruleLog.push(`late watch ${n}`),
    );
  }

  async stop() {
    ruleLog.push("stop begins");
    this.n = 100;
    await flush();
    ruleLog.push("stop done");
    this.late?.();
  }
}

export class WatchViewModelImpl implements WatchViewModel {
  constructor(private readonly watching: Watching) {}

  get n() {
    return this.watching.n;
  }

  bump() {
    this.watching.n++;
  }
}

/** Built only when asked for. */
export class Later {
  constructor() {
    ruleLog.push("later built");
  }
}

/** Made for the props it is given. */
export class Item {
  constructor(private readonly props: Props<{ n: number }>) {}

  get n() {
    return this.props.n;
  }
}

export class LazyViewModelImpl implements LazyViewModel {
  constructor(
    private readonly later: Lazy<Later>,
    private readonly items: Factory<Item, { n: number }>,
  ) {}

  shown = "lazy";

  /** Whether two get() calls gave the same instance. */
  checkLater() {
    this.shown = this.later.get() === this.later.get() ? "same later" : "different later";
  }

  makeItems() {
    const a = this.items.create({ n: 1 });
    const b = this.items.create({ n: 2 });
    this.shown = `items ${a.n} ${b.n} ${a === b ? "same" : "different"}`;
  }
}

/** Its start() never settles. */
export class Stuck implements OnStart {
  async start() {
    ruleLog.push("stuck begins");
    await new Promise<never>(() => {});
  }
}

/** Needs the stuck service, and starts after it was called, not after it finished. */
export class Dependent implements OnStart {
  constructor(readonly stuck: Stuck) {}

  start() {
    ruleLog.push("dependent started");
  }
}

export class OrderViewModelImpl implements OrderViewModel {
  constructor(private readonly dependent: Dependent) {}

  get text() {
    return this.dependent ? "ordered" : "";
  }
}
