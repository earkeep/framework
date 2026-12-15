import type { OnConnect, OnDisconnect, OnStart, Props, Started } from "@earkeep/framework";
import type { GuardedViewModel, ProbeProps, ProbeViewModel, QuietViewModel, SignalViewModel } from "./types.ts";

/** What the fixtures of the rule tests did, in order (a test reads and clears it). */
export const ruleLog: string[] = [];

/** Loads for as long as nothing aborts it, as a `fetch` does: only the signal ends it. */
export class Loader implements OnStart {
  data = "none";

  async start(signal: AbortSignal) {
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
