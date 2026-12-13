import { UIElement } from "@earkeep/framework";

type PickerEvents = { pick: string; back: void; "pick-two": { a: number } };

/** An element that declares the events it emits. */
export class DeclaredPicker extends UIElement<{ label: string }, PickerEvents> {
  render({ label }: { label: string }) {
    return (
      <div>
        <button class="back" on:click={this.emits("back")}>
          {label}
        </button>
        <button class="pick" on:click={this.emits("pick", "x")}>
          pick
        </button>
        <button class="quiet" on:click={() => this.emit("back", undefined, { bubbles: false, composed: false, cancelable: false })}>
          quiet
        </button>
      </div>
    );
  }

  /** For the type tests: these are the calls a type error refuses. */
  check() {
    this.emit("back");
    this.emit("pick", "a");
    this.emit("pick-two", { a: 1 });
    // @ts-expect-error not a declared event
    this.emit("bak");
    // @ts-expect-error back has no detail
    this.emit("back", 1);
    // @ts-expect-error pick needs its detail
    this.emit("pick");
    // @ts-expect-error pick's detail is a string
    this.emit("pick", 1);
    // @ts-expect-error not a declared event
    this.emits("bak");
    // @ts-expect-error pick's detail is a string
    this.emits("pick", 1);
    return this.emit("back", undefined, { bubbles: false });
  }
}

// A native name is refused in the map.
// @ts-expect-error `close` is an event of the DOM
export class NativeName extends UIElement<{}, { close: void }> {
  render() {
    return <p />;
  }
}
