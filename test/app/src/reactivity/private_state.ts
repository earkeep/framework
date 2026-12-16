/** Classes that keep what a reader reads in `#` fields, which are not observable (RX-19). */
export class Draft {
  #key = "";
  /** A tracked field, for comparison. */
  shown = "";

  get keyInput() {
    return this.#key;
  }
  set keyInput(value: string) {
    this.#key = value;
  }

  get mirror() {
    return this.shown;
  }

  /** What an effect reads in `#key` directly. */
  readKey() {
    return this.#key;
  }
  writeKey(value: string) {
    this.#key = value;
  }
}
