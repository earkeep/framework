/** Not observable: a plain module-level object, used to count getter calls. */
export const calls = { doubled: 0, quadrupled: 0 };

export class Counter {
  count = 0;
  step = 1;
  #secret = 41;

  get doubled() {
    calls.doubled++;
    return this.count * 2;
  }

  get quadrupled() {
    calls.quadrupled++;
    return this.doubled * 2;
  }

  /** An arrow function field: `this` must be the real instance. */
  increment = () => {
    this.count += this.step;
  };

  add(n: number) {
    this.count += n;
  }

  revealSecret() {
    return ++this.#secret;
  }

  self() {
    return this;
  }
}
