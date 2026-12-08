import type { OnStart, OnStop } from "@earkeep/framework";
import { effect, watch } from "@earkeep/framework";
import { log, gate } from "./log";
import { Counter } from "../reactivity/counter";

export class AlphaModel implements OnStart, OnStop {
  ready = false;

  async start() {
    log.push("alpha:start");
    await gate("alpha");
    this.ready = true;
    log.push("alpha:ready");
  }

  stop() {
    log.push("alpha:stop");
  }
}

export class BetaModel implements OnStart, OnStop {
  constructor(private alpha: AlphaModel) {}

  async start() {
    log.push(`beta:start alpha.ready=${this.alpha.ready}`);
    await gate("beta");
    log.push("beta:ready");
  }

  async stop() {
    log.push(`beta:stop alpha.ready=${this.alpha.ready}`);
    await Promise.resolve();
    log.push("beta:stopped");
  }
}

export class GammaModel implements OnStart, OnStop {
  constructor(private alpha: AlphaModel) {}

  async start() {
    log.push(`gamma:start alpha.ready=${this.alpha.ready}`);
    await gate("gamma");
    log.push("gamma:ready");
  }

  stop() {
    log.push("gamma:stop");
  }
}

export class DeltaModel implements OnStart, OnStop {
  constructor(
    private beta: BetaModel,
    private gamma: GammaModel,
  ) {}

  start() {
    log.push("delta:start");
  }

  stop() {
    log.push("delta:stop");
  }
}

/** Has no start(): it is never stopped either. */
export class PlainModel implements OnStop {
  stop() {
    log.push("plain:stop");
  }
}

export class FlakyModel implements OnStart, OnStop {
  async start() {
    log.push("flaky:start");
    await gate("flaky");
  }

  stop() {
    log.push("flaky:stop");
  }
}

export class DownstreamModel implements OnStart, OnStop {
  constructor(private flaky: FlakyModel) {}

  start() {
    log.push("downstream:start");
  }

  stop() {
    log.push("downstream:stop");
  }
}

export class SlowModel implements OnStart, OnStop {
  aborted = false;

  async start(signal: AbortSignal) {
    log.push("slow:start");
    signal.addEventListener("abort", () => {
      this.aborted = true;
      log.push("slow:aborted");
    });
    await gate("slow");
    log.push(`slow:done aborted=${signal.aborted}`);
  }

  stop() {
    log.push("slow:stop");
  }
}

export class WatcherModel implements OnStart {
  constructor(private counter: Counter) {}

  start() {
    effect(() => log.push(`effect:${this.counter.count}`));
    watch(
      () => this.counter.count,
      (n, previous) => log.push(`watch:${previous}->${n}`),
    );
  }
}
