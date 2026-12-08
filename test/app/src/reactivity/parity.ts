/** Getters whose value often stays the same while their inputs change. */
export class Parity {
  n = 0;

  get even(): boolean {
    return this.n % 2 === 0;
  }

  get label(): string {
    return this.even ? "even" : "odd";
  }
}

/** A getter that cannot work with a half-set range. */
export class Range {
  lo = 0;
  hi = 0;

  get width(): number {
    if (this.hi < this.lo) throw new Error(`half-set range ${this.lo}..${this.hi}`);
    return this.hi - this.lo;
  }

  set(lo: number, hi: number) {
    this.lo = lo;
    this.hi = hi;
  }
}
