/** A getter that, once worked out, stops the effect following another getter of the same instance. */
export class Closing {
  n = 0;
  stop: () => void = () => {};

  get first(): number {
    if (this.n === 1) this.stop();
    return this.n;
  }

  get second(): number {
    return this.n * 2;
  }
}

/** Getters that read each other while the writes settle: `total` works `sum` and `base` out before they settle. */
export class Chain {
  n = 0;

  get base(): number {
    return this.n;
  }

  get sum(): number {
    return this.base + this.n;
  }

  get total(): number {
    void this.n;
    return this.sum;
  }
}

/** A getter that throws for one value of `n`, while something follows it. */
export class Fragile {
  n = 0;
  other = 0;

  get checked(): number {
    if (this.n === 1) throw new Error("half-written");
    return this.n;
  }
}

/** A getter over a list, for an effect that reads it and rewrites the list. */
export class Sorted {
  items: number[] = [2, 1];
  get sorted(): number[] {
    return [...this.items].sort();
  }
}

/** A getter that throws before it reads anything. */
export class Unread {
  ready = false;
  get value(): number {
    if (!Unread.allowed) throw new Error("not yet");
    return this.ready ? 1 : 0;
  }
  static allowed = false;
}

/** Two fields two effects keep bumping for each other. */
export class PingPong {
  a = 0;
  b = 0;
}
