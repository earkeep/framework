import { describe, it, expect, beforeEach } from "vitest";
import { watch, effect, selector, flush } from "@earkeep/framework";
import { Counter, calls } from "../src/reactivity/counter";
import { Parity, Range } from "../src/reactivity/parity";
import { Chain, Closing, Fragile, PingPong, Sorted, Unread } from "../src/reactivity/closing";
import { Draft } from "../src/reactivity/private_state";
import { Board } from "../src/reactivity/board";
import { Directory } from "../src/reactivity/directory";
import { Loader, type DataSource } from "../src/reactivity/loader";
import { Circle, Closed, Either, Flexible, Holder, Temperature } from "../src/reactivity/shapes";
import { TodoModel } from "../src/todos/todo_model";
import { FakeTodoApi } from "../src/todos/testing/fake_todo_api";
import { captureErrors } from "./helpers";

/** Collect every value `read` produces, starting with the current one. */
function record<T>(read: () => T) {
  const values: T[] = [];
  const dispose = effect(() => {
    values.push(read());
  });
  return { values, dispose };
}

/** Resolve once `predicate` is true. */
function until(predicate: () => boolean) {
  return new Promise<void>((resolve) => {
    const dispose = effect(() => {
      if (predicate()) {
        queueMicrotask(() => dispose());
        resolve();
      }
    });
  });
}

beforeEach(() => {
  calls.doubled = 0;
  calls.quadrupled = 0;
});

describe("observable fields", () => {
  it("calls watch with the new and the previous value (RX-15)", () => {
    const counter = new Counter();
    const seen: [number, number][] = [];
    watch(
      () => counter.count,
      (value, previous) => seen.push([value, previous]),
    );
    counter.count = 1;
    flush();
    counter.add(2);
    flush();
    expect(seen).toEqual([
      [1, 0],
      [3, 1],
    ]);
  });

  it("queues watch until a flush, as in the docs example", () => {
    const todos = new TodoModel(new FakeTodoApi());
    const logged: number[] = [];
    const stop = watch(
      () => todos.items.length,
      (n) => logged.push(n),
    );
    todos.add("Buy milk");
    expect(logged).toEqual([]);
    flush();
    expect(logged).toEqual([1]);
    stop();
    todos.add("Write docs");
    flush();
    expect(logged).toEqual([1]);
  });

  it("does not notify when the same value is assigned again (RX-1)", () => {
    const counter = new Counter();
    const seen: number[] = [];
    watch(
      () => counter.count,
      (n) => seen.push(n),
    );
    counter.count = 0;
    flush();
    counter.count = 5;
    flush();
    counter.count = 5;
    flush();
    expect(seen).toEqual([5]);
  });

  it("treats NaN as equal to NaN", () => {
    const counter = new Counter();
    counter.count = NaN;
    const seen: number[] = [];
    watch(
      () => counter.count,
      (n) => seen.push(n),
    );
    counter.count = NaN;
    flush();
    expect(seen).toEqual([]);
  });

  it("only calls watch when the watched expression changes", () => {
    const counter = new Counter();
    const seen: boolean[] = [];
    watch(
      () => counter.count > 2,
      (big) => seen.push(big),
    );
    for (const n of [1, 2, 3, 4, 0]) {
      counter.count = n;
      flush();
    }
    expect(seen).toEqual([true, false]);
  });

  it("runs effect at once and again after every change (RX-1, RX-15)", () => {
    const counter = new Counter();
    const { values } = record(() => counter.count);
    counter.increment();
    flush();
    counter.increment();
    flush();
    expect(values).toEqual([0, 1, 2]);
  });

  it("runs an effect once for several writes made before it runs, with the final state", () => {
    const counter = new Counter();
    const { values } = record(() => counter.count);
    counter.increment();
    counter.increment();
    counter.increment();
    expect(values).toEqual([0]);
    flush();
    expect(values).toEqual([0, 3]);
  });

  it("reports only the start and the end of several writes to watch (RX-15)", () => {
    const counter = new Counter();
    const seen: [number, number][] = [];
    watch(
      () => counter.count,
      (value, previous) => seen.push([value, previous]),
    );
    counter.count = 1;
    counter.count = 2;
    counter.count = 3;
    flush();
    expect(seen).toEqual([[3, 0]]);
  });

  it("does not call watch when the writes before a flush end where they started", () => {
    const counter = new Counter();
    const seen: number[] = [];
    watch(
      () => counter.count,
      (n) => seen.push(n),
    );
    counter.count = 1;
    counter.count = 0;
    flush();
    expect(seen).toEqual([]);
  });

  it("runs a queued effect in a microtask without a flush", async () => {
    const counter = new Counter();
    const { values } = record(() => counter.count);
    counter.increment();
    expect(values).toEqual([0]);
    await Promise.resolve();
    expect(values).toEqual([0, 1]);
  });

  it("runs an effect queued twice before it runs only once", () => {
    const counter = new Counter();
    const { values } = record(() => `${counter.count}/${counter.step}`);
    counter.count = 1;
    counter.step = 2;
    counter.count = 2;
    flush();
    expect(values).toEqual(["0/1", "2/2"]);
  });

  it("does not run an effect disposed while it was queued", () => {
    const counter = new Counter();
    const { values, dispose } = record(() => counter.count);
    counter.increment();
    dispose();
    flush();
    expect(values).toEqual([0]);
  });

  it("does not queue an effect again for a write it makes to what it read while running", () => {
    const counter = new Counter();
    let runs = 0;
    effect(() => {
      runs++;
      if (counter.count < 5) counter.count = counter.count + 1;
    });
    expect(runs).toBe(1);
    flush();
    expect(runs).toBe(1);
    expect(counter.count).toBe(1);
  });

  it("runs the effects an effect queues in turn within the same flush", () => {
    const a = new Counter();
    const b = new Counter();
    const seen: number[] = [];
    effect(() => {
      b.count = a.count * 10;
    });
    effect(() => void seen.push(b.count));
    a.count = 1;
    flush();
    expect(seen).toEqual([0, 10]);
  });

  it("reports an error thrown in a queued effect and still runs the others", () => {
    const counter = new Counter();
    let armed = false;
    effect(() => {
      void counter.count;
      if (armed) throw new Error("boom");
    });
    armed = true;
    const { values } = record(() => counter.count);
    counter.increment();
    const errors = captureErrors(() => flush());
    expect(values).toEqual([0, 1]);
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("boom");
  });

  it("stops an effect when disposed", () => {
    const counter = new Counter();
    const { values, dispose } = record(() => counter.count);
    dispose();
    counter.increment();
    flush();
    expect(values).toEqual([0]);
  });

  it("tracks only what the last run read", () => {
    const counter = new Counter();
    const runs: string[] = [];
    effect(() => {
      runs.push(counter.count > 0 ? `step ${counter.step}` : "zero");
    });
    counter.step = 2; // not read yet
    flush();
    expect(runs).toEqual(["zero"]);
    counter.count = 1;
    flush();
    counter.step = 3;
    flush();
    counter.count = 0;
    flush();
    counter.step = 4; // no longer read
    flush();
    expect(runs).toEqual(["zero", "step 2", "step 3", "zero"]);
  });

  it("keeps instances independent", () => {
    const a = new Counter();
    const b = new Counter();
    const { values } = record(() => a.count);
    b.increment();
    flush();
    expect(values).toEqual([0]);
  });

  it("does not track reads made inside watch callbacks", () => {
    const counter = new Counter();
    const seen: string[] = [];
    watch(
      () => counter.count,
      (n) => seen.push(`${n}x${counter.step}`),
    );
    counter.step = 9;
    flush();
    counter.count = 1;
    flush();
    counter.step = 10;
    flush();
    expect(seen).toEqual(["1x9"]);
  });
});

describe("getters are cached computed values", () => {
  it("computes once for several reads and again only after a change (RX-2)", () => {
    const counter = new Counter();
    const { values } = record(() => counter.doubled);
    expect(counter.doubled).toBe(0);
    expect(counter.doubled).toBe(0);
    expect(calls.doubled).toBe(1);
    counter.count = 2;
    flush();
    expect(values).toEqual([0, 4]);
    expect(counter.doubled).toBe(4);
    expect(calls.doubled).toBe(2);
  });

  it("does not recompute when an unrelated field changes", () => {
    const counter = new Counter();
    record(() => counter.doubled);
    counter.step = 5;
    expect(calls.doubled).toBe(1);
  });

  it("chains getters through other getters", () => {
    const counter = new Counter();
    const { values } = record(() => counter.quadrupled);
    counter.count = 1;
    flush();
    counter.count = 2;
    flush();
    expect(values).toEqual([0, 4, 8]);
    expect(calls.quadrupled).toBe(3);
  });

  it("tracks through to another model", () => {
    const todos = new TodoModel(new FakeTodoApi());
    const remaining = () => todos.items.filter((t) => !t.done).length;
    const { values } = record(remaining);
    todos.add("a");
    flush();
    todos.add("b");
    flush();
    todos.toggle(todos.items[0].id);
    flush();
    expect(values).toEqual([0, 1, 2, 1]);
  });

  it("supports a setter next to the getter", () => {
    const t = new Temperature();
    const { values } = record(() => t.fahrenheit);
    t.fahrenheit = 212;
    flush();
    expect(t.celsius).toBe(100);
    t.celsius = 0;
    flush();
    expect(values).toEqual([32, 212, 32]);
  });
});

describe("getters tell their readers only of a change", () => {
  it("does not rerun an effect when a getter's inputs change but its value does not (RX-7)", () => {
    const parity = new Parity();
    const { values } = record(() => parity.even);
    parity.n = 2;
    flush();
    parity.n = 4;
    flush();
    expect(values).toEqual([true]);
    parity.n = 5;
    flush();
    expect(values).toEqual([true, false]);
  });

  it("stops at an unchanged getter in a chain of them", () => {
    const parity = new Parity();
    const { values } = record(() => parity.label);
    parity.n = 2;
    flush();
    expect(values).toEqual(["even"]);
    parity.n = 3;
    flush();
    expect(values).toEqual(["even", "odd"]);
  });

  it("works a getter out once the writes are done, never from half of them, and runs its reader once (RX-6, RX-7)", () => {
    const range = new Range();
    const { values } = record(() => range.width);
    // lo = 5 alone would make the range invalid: the getter settles only when the queue runs.
    range.lo = 5;
    range.hi = 10;
    expect(values).toEqual([0]);
    flush();
    expect(values).toEqual([0, 5]);
  });

  it("still gives a getter read between writes its value at that moment (RX-7)", () => {
    const parity = new Parity();
    const seen: boolean[] = [];
    const { values } = record(() => parity.even);
    parity.n = 1;
    seen.push(parity.even);
    parity.n = 2;
    flush();
    expect(seen).toEqual([false]);
    // Its reader saw `true` before the writes and `true` once they settled: nothing to tell.
    expect(values).toEqual([true]);
  });

  it("leaves a getter whose last reader was stopped while the writes settled to be worked out when read", () => {
    const box = new Closing();
    const first = record(() => box.first);
    const second = record(() => box.second);
    box.stop = second.dispose;
    box.n = 1;
    flush();
    expect(first.values).toEqual([0, 1]);
    expect(second.values).toEqual([0]);
    expect(box.second).toBe(2);
  });

  it("settles getters that read each other while the writes settle, each telling its readers once", () => {
    const chain = new Chain();
    const { values } = record(() => chain.total);
    chain.n = 1;
    flush();
    expect(values).toEqual([0, 2]);
    expect(chain.sum).toBe(2);
  });

  it("works out a getter whose readers all went away when it is next read", () => {
    const parity = new Parity();
    const { dispose } = record(() => parity.even);
    dispose();
    parity.n = 1;
    expect(parity.even).toBe(false);
  });

  it("works out a getter nothing follows when it is next read", () => {
    const parity = new Parity();
    expect(parity.even).toBe(true);
    parity.n = 3;
    expect(parity.even).toBe(false);
  });

  it("leaves a getter whose last reader went away before the flush to be worked out when read", () => {
    const parity = new Parity();
    const { values, dispose } = record(() => parity.even);
    parity.n = 1;
    dispose();
    flush();
    expect(values).toEqual([true]);
    expect(parity.even).toBe(false);
  });
});

describe("#private fields", () => {
  it("RX-19: does not notify a reader of a # field when it changes", () => {
    const draft = new Draft();
    const { values } = record(() => draft.readKey());
    draft.writeKey("a");
    flush();
    expect(values).toEqual([""]);
    expect(draft.readKey()).toBe("a");
  });

  it("RX-19: caches a getter that reads only # fields, with its setter, at the first value for good", () => {
    const draft = new Draft();
    expect(draft.keyInput).toBe("");
    draft.keyInput = "typed";
    expect(draft.keyInput).toBe("");
    expect(draft.readKey()).toBe("typed");
  });

  it("RX-19: keeps a getter over a tracked field current", () => {
    const draft = new Draft();
    const { values } = record(() => draft.mirror);
    draft.shown = "x";
    flush();
    expect(values).toEqual(["", "x"]);
  });
});

describe("the real instance", () => {
  it("keeps `this` the real instance, so #private fields and arrow functions work (RX-5)", () => {
    const counter = new Counter();
    expect(counter.revealSecret()).toBe(42);
    expect(counter.self()).toBe(counter);
    const { increment } = counter;
    increment(); // detached arrow function
    expect(counter.count).toBe(1);
    expect(counter).toBeInstanceOf(Counter);
  });

  it("observes inherited and own fields, and overridden getters", () => {
    const circle = new Circle();
    const { values } = record(() => `${circle.label} ${circle.area}`);
    circle.radius = 2;
    flush();
    circle.name = "circle";
    flush();
    expect(values).toEqual(["shape(1) 3", "shape(2) 13", "circle(2) 13"]);
  });

  it("does not wrap class instances stored in fields", () => {
    const holder = new Holder();
    const child = holder.child;
    expect(holder.child).toBe(child);
    expect(child).toBeInstanceOf(Counter);
    const { values } = record(() => holder.child.count);
    child.increment();
    flush();
    holder.child = new Counter();
    flush();
    expect(values).toEqual([0, 1, 0]);
  });

  it("leaves other built-ins such as Date alone, and tracks replacing them", () => {
    const holder = new Holder();
    const { values } = record(() => holder.when.getTime());
    holder.when = new Date(1000);
    flush();
    expect(values).toEqual([0, 1000]);
  });

  it("is enumerable and serializes like a plain object", () => {
    const counter = new Counter();
    counter.count = 3;
    expect(Object.keys(counter)).toEqual(expect.arrayContaining(["count", "step"]));
    expect(JSON.parse(JSON.stringify(counter))).toMatchObject({ count: 3, step: 1 });
  });
});

describe("arrays", () => {
  let board: Board;
  beforeEach(() => {
    board = new Board();
    flush();
  });

  it("tracks push, and getters that filter the array", () => {
    const { values } = record(() => `${board.cards.length}/${board.open.length}`);
    board.add("a");
    flush();
    board.add("b");
    flush();
    expect(values).toEqual(["0/0", "1/1", "2/2"]);
  });

  it("tracks changes to objects inside the array (RX-3)", () => {
    const a = board.add("a");
    board.add("b");
    flush();
    const { values } = record(() => board.open.map((c) => c.title).join(","));
    board.complete(a.id);
    flush();
    board.cards[1].title = "B";
    flush();
    expect(values).toEqual(["a,b", "b", "B"]);
  });

  it("notifies once for a mutation that moves many items, and returns observable items", () => {
    ["a", "b", "c", "d"].forEach((t) => board.add(t));
    const { values } = record(() => board.titles);
    board.cards.splice(0, 1);
    flush();
    board.cards.push(...["e", "f", "g"].map((title, i) => ({ id: 50 + i, title, done: false, labels: [] })));
    flush();
    expect(values).toEqual(["a,b,c,d", "b,c,d", "b,c,d,e,f,g"]);
    const [removed] = board.cards.splice(0, 1);
    const popped = board.cards.pop()!;
    const seen: string[] = [];
    effect(() => void seen.push(`${removed.title}/${popped.title}`));
    removed.title = "B";
    flush();
    popped.title = "G";
    flush();
    expect(seen).toEqual(["b/g", "B/g", "B/G"]);
    expect(board.cards.reverse()).toBe(board.cards);
  });

  it("tracks pop, shift, unshift and splice", () => {
    ["a", "b", "c", "d"].forEach((t) => board.add(t));
    const { values } = record(() => board.titles);
    board.cards.pop();
    flush();
    board.cards.shift();
    flush();
    board.cards.unshift({ id: 99, title: "z", done: false, labels: [] });
    flush();
    board.cards.splice(1, 1, { id: 100, title: "y", done: false, labels: [] });
    flush();
    expect(values).toEqual(["a,b,c,d", "a,b,c", "b,c", "z,b,c", "z,y,c"]);
  });

  it("tracks sort and reverse", () => {
    ["b", "c", "a"].forEach((t) => board.add(t));
    const { values } = record(() => board.titles);
    board.cards.sort((x, y) => x.title.localeCompare(y.title));
    flush();
    board.cards.reverse();
    flush();
    expect(values.at(-2)).toBe("a,b,c");
    expect(values.at(-1)).toBe("c,b,a");
  });

  it("tracks index assignment and length assignment", () => {
    ["a", "b", "c"].forEach((t) => board.add(t));
    const { values } = record(() => board.titles);
    board.cards[1] = { id: 7, title: "B", done: false, labels: [] };
    flush();
    board.cards.length = 1;
    flush();
    expect(values).toEqual(["a,b,c", "a,B,c", "a"]);
  });

  it("tracks an item read by index", () => {
    board.add("a");
    flush();
    const { values } = record(() => board.cards[0]?.title);
    board.cards[0].title = "A";
    flush();
    board.cards.splice(0, 1);
    flush();
    expect(values).toEqual(["a", "A", undefined]);
  });

  it("tracks nested arrays", () => {
    const { values } = record(() => board.grid[0][1]);
    board.grid[0][1] = 5;
    flush();
    board.grid[1][0] = 9; // not read
    flush();
    board.grid[0] = [1, 2];
    flush();
    expect(values).toEqual([0, 5, 2]);
  });

  it("tracks arrays inside objects inside arrays", () => {
    const card = board.add("a");
    const { values } = record(() => board.cards[0].labels.join("+"));
    board.cards[0].labels.push("x");
    flush();
    board.cards[0].labels.push("y");
    flush();
    expect(values).toEqual(["", "x", "x+y"]);
    expect(card.labels).toEqual(["x", "y"]);
  });

  it("tracks iteration with for…of, find, some and every", () => {
    board.add("a");
    flush();
    const { values } = record(() => {
      const titles: string[] = [];
      for (const card of board.cards) titles.push(card.title);
      return `${titles.join()}|${board.cards.find((c) => c.done)?.title ?? "-"}|${board.cards.some((c) => c.done)}|${board.cards.every((c) => c.done)}`;
    });
    board.complete(1);
    flush();
    board.add("b");
    flush();
    expect(values).toEqual(["a|-|false|false", "a|a|true|true", "a,b|a|true|false"]);
  });

  it("tracks replacing the whole array", () => {
    board.add("a");
    flush();
    const { values } = record(() => board.titles);
    board.cards = [{ id: 5, title: "new", done: false, labels: [] }];
    flush();
    board.cards.push({ id: 6, title: "newer", done: false, labels: [] });
    flush();
    expect(values).toEqual(["a", "new", "new,newer"]);
  });

  it("keeps identity stable across reads", () => {
    board.add("a");
    flush();
    expect(board.cards).toBe(board.cards);
    expect(board.cards[0]).toBe(board.cards[0]);
    expect(Array.isArray(board.cards)).toBe(true);
  });

  it("finds objects by the reference that was pushed", () => {
    const card = board.add("a");
    expect(board.cards.includes(card)).toBe(true);
    expect(board.cards.indexOf(card)).toBe(0);
    expect(board.cards.indexOf(board.cards[0])).toBe(0);
  });

  it("serializes to plain data", () => {
    board.add("a");
    flush();
    expect(JSON.parse(JSON.stringify(board.cards))).toEqual([{ id: 1, title: "a", done: false, labels: [] }]);
    expect([...board.cards].map((c) => c.title)).toEqual(["a"]);
  });

  it("does not notify for a mutation that changes nothing", () => {
    board.add("a");
    flush();
    const { values } = record(() => board.titles);
    board.cards[0].title = "a";
    flush();
    expect(values).toEqual(["a"]);
  });
});

describe("plain objects (RX-3)", () => {
  it("tracks nested properties", () => {
    const board = new Board();
    const { values } = record(() => board.meta.owner.name);
    board.meta.owner.name = "Grace";
    flush();
    board.meta.owner = { name: "Linus" };
    flush();
    board.meta.title = "unrelated";
    flush();
    expect(values).toEqual(["Ada", "Grace", "Linus"]);
  });

  it("tracks keys that are added and deleted", () => {
    const board = new Board();
    const { values } = record(() => Object.keys(board.meta.extra).join(","));
    board.meta.extra.color = "red";
    flush();
    board.meta.extra.size = "L";
    flush();
    delete board.meta.extra.color;
    flush();
    expect(values).toEqual(["", "color", "color,size", "size"]);
  });

  it("tracks the `in` operator and missing keys", () => {
    const board = new Board();
    const { values } = record(() => ("color" in board.meta.extra) + ":" + (board.meta.extra.color ?? "none"));
    board.meta.extra.color = "red";
    flush();
    expect(values).toEqual(["false:none", "true:red"]);
  });
});

describe("Map and Set (RX-3)", () => {
  it("tracks set, get, has, delete and size on a Map", () => {
    const dir = new Directory();
    const { values } = record(() => `${dir.size}:${dir.people.has("a")}:${dir.people.get("a")?.name ?? "-"}`);
    dir.people.set("a", { name: "Ada" });
    flush();
    dir.people.set("b", { name: "Bob" });
    flush();
    dir.people.delete("a");
    flush();
    dir.people.clear();
    flush();
    expect(values).toEqual(["0:false:-", "1:true:Ada", "2:true:Ada", "1:false:-", "0:false:-"]);
  });

  it("tracks iteration over a Map, and objects stored in it", () => {
    const dir = new Directory();
    dir.people.set("a", { name: "Ada" });
    flush();
    const { values } = record(() => dir.names);
    dir.people.set("b", { name: "Bob" });
    flush();
    dir.people.get("a")!.name = "Zed";
    flush();
    expect(values).toEqual(["Ada", "Ada,Bob", "Bob,Zed"]);
  });

  it("tracks forEach and entries", () => {
    const dir = new Directory();
    const { values } = record(() => {
      const out: string[] = [];
      dir.people.forEach((p, k) => out.push(`${k}=${p.name}`));
      return `${out.join()}|${[...dir.people.entries()].length}`;
    });
    dir.people.set("x", { name: "X" });
    flush();
    expect(values).toEqual(["|0", "x=X|1"]);
  });

  it("tracks add, delete, has and iteration on a Set", () => {
    const dir = new Directory();
    const { values } = record(() => `${[...dir.tags].join()}|${dir.tags.has("b")}|${dir.tags.size}`);
    dir.tags.add("a");
    flush();
    dir.tags.add("b");
    flush();
    dir.tags.add("b"); // already there
    flush();
    dir.tags.delete("a");
    flush();
    expect(values).toEqual(["|false|0", "a|false|1", "a,b|true|2", "b|true|1"]);
  });

  it("is still a real Map and Set", () => {
    const dir = new Directory();
    expect(dir.people).toBeInstanceOf(Map);
    expect(dir.tags).toBeInstanceOf(Set);
  });
});

describe("async", () => {
  const source = (pages: Record<number, () => Promise<string[]>>): DataSource => ({
    fetch: (page) => pages[page](),
  });

  it("goes through loading to done, and the data arrives after the await", async () => {
    const loader = new Loader(source({ 1: async () => ["a", "b"] }));
    const { values } = record(() => `${loader.status}:${loader.count}`);
    const done = loader.load();
    flush();
    expect(values).toEqual(["idle:0", "loading:0"]);
    await done;
    flush();
    // The data and the status were set together, after the await: one run sees both.
    expect(values).toEqual(["idle:0", "loading:0", "done:2"]);
  });

  it("records an error state", async () => {
    const loader = new Loader(
      source({
        1: async () => {
          throw new Error("offline");
        },
      }),
    );
    const statuses: string[] = [];
    watch(
      () => loader.status,
      (s) => statuses.push(s),
    );
    const done = loader.load();
    flush();
    await done;
    flush();
    expect(statuses).toEqual(["loading", "error"]);
    expect(loader.error).toBe("offline");
  });

  it("appends pages in the order they resolve", async () => {
    let releaseFirst!: () => void;
    const first = new Promise<void>((r) => (releaseFirst = r));
    const loader = new Loader(
      source({
        1: async () => {
          await first;
          return ["p1"];
        },
        2: async () => ["p2a", "p2b"],
      }),
    );
    const counts: number[] = [];
    watch(
      () => loader.count,
      (n) => counts.push(n),
    );
    const done = loader.loadPages([1, 2]);
    await until(() => loader.count === 2);
    expect(loader.data).toEqual(["p2a", "p2b"]);
    releaseFirst();
    await done;
    expect(counts).toEqual([2, 3]);
    expect(loader.data).toEqual(["p2a", "p2b", "p1"]);
    expect(loader.status).toBe("done");
  });

  it("re-runs effects for changes made after an await", async () => {
    const loader = new Loader(source({ 1: async () => ["x"], 2: async () => ["y", "z"] }));
    const { values } = record(() => loader.data.join());
    await loader.load(1);
    await loader.load(2);
    expect(values).toEqual(["", "x", "y,z"]);
  });

  it("can wait for a state with an effect", async () => {
    const loader = new Loader(source({ 1: () => new Promise((r) => setTimeout(() => r(["late"]), 5)) }));
    void loader.load();
    await until(() => loader.status === "done");
    expect(loader.data).toEqual(["late"]);
  });

  it("starts a model asynchronously, as TodoModel does", async () => {
    const todos = new TodoModel(new FakeTodoApi([{ id: "1", title: "Buy milk", done: false }]));
    const loading: boolean[] = [];
    watch(
      () => todos.loading,
      (l) => loading.push(l),
    );
    await todos.start(new AbortController().signal);
    expect(loading).toEqual([true, false]);
    expect(todos.items.map((t) => t.title)).toEqual(["Buy milk"]);
  });
});

describe("instances of one class with different fields", () => {
  it("observes every field of each instance", () => {
    const plain = new Flexible();
    const extended = new Flexible(5);
    const seen: string[] = [];
    effect(() => void seen.push(`${plain.base}/${extended.base}/${extended.extra}`));
    plain.base = 2;
    flush();
    extended.extra = 6;
    flush();
    expect(seen).toEqual(["1/1/5", "2/1/5", "2/1/6"]);
    expect(Object.keys(extended)).toEqual(["base", "extra"]);
  });

  it("observes instances whose fields have other names", () => {
    const left = new Either("left");
    const right = new Either("right");
    const seen: number[] = [];
    effect(() => void seen.push(left.left + right.right));
    right.right = 5;
    flush();
    expect(seen).toEqual([2, 6]);
  });
});

describe("instances closed to new properties", () => {
  it("stay plain objects that work as usual", () => {
    const closed = new Closed();
    closed.value = 2;
    expect(closed.value).toBe(2);
    expect(Object.isExtensible(closed)).toBe(false);
  });
});

describe("dependencies a run no longer reads", () => {
  it("stops following its only dependency once it is not read", () => {
    const counter = new Counter();
    const gate = { open: true }; // plain and not observable
    let runs = 0;
    effect(() => {
      runs++;
      if (gate.open) void counter.count;
    });
    gate.open = false;
    counter.increment();
    flush();
    expect(runs).toBe(2);
    counter.increment();
    flush();
    expect(runs).toBe(2);
  });
});

describe("selector", () => {
  it("notifies only what asked about the previous or the new key (RX-17)", () => {
    const counter = new Counter();
    const isCurrent = selector(() => counter.count);
    const runs = [0, 0, 0, 0];
    const shown: boolean[] = [];
    runs.forEach((_, key) =>
      effect(() => {
        runs[key]++;
        shown[key] = isCurrent(key);
      }),
    );
    expect(shown).toEqual([true, false, false, false]);
    counter.increment();
    flush();
    expect(shown).toEqual([false, true, false, false]);
    expect(runs).toEqual([2, 2, 1, 1]);
    counter.increment();
    flush();
    counter.increment();
    flush();
    expect(shown).toEqual([false, false, false, true]);
    expect(runs).toEqual([2, 3, 3, 2]);
  });

  it("notifies nothing when the source gives the same key again", () => {
    const counter = new Counter();
    const isCurrent = selector(() => Math.min(counter.count, 1));
    let runs = 0;
    effect(() => {
      runs++;
      isCurrent(1);
    });
    counter.increment();
    flush();
    counter.increment();
    flush();
    expect(runs).toBe(2);
  });

  it("answers outside tracking, and forgets keys nobody follows", () => {
    const counter = new Counter();
    const isCurrent = selector(() => counter.count);
    expect(isCurrent(0)).toBe(true);
    // Each followed once and let go.
    for (let key = 100; key < 170; key++) effect(() => void isCurrent(key))();
    let seen = false;
    effect(() => void (seen = isCurrent(1)));
    counter.increment();
    flush();
    expect(seen).toBe(true);
  });
});

describe("a getter that throws while it settles", () => {
  it("lets its readers meet the error, follows later changes, and leaves other effects running", () => {
    const f = new Fragile();
    const checked: number[] = [];
    const others: number[] = [];
    const a = effect(() => {
      try {
        checked.push(f.checked);
      } catch {
        checked.push(-1);
      }
    });
    const b = effect(() => {
      others.push(f.other);
    });
    f.n = 1;
    f.other = 1;
    flush();
    expect(checked).toEqual([0, -1]);
    expect(others).toEqual([0, 1]);
    // Back to the value it had before it threw: its readers saw the error, so they hear of it.
    f.n = 0;
    flush();
    expect(checked).toEqual([0, -1, 0]);
    f.n = 2;
    flush();
    expect(checked).toEqual([0, -1, 0, 2]);
    a();
    b();
  });
});

describe("the queue does not hang or wedge", () => {
  it("does not queue an effect again for a getter its own write changed", () => {
    const list = new Sorted();
    let runs = 0;
    const stop = effect(() => {
      runs++;
      void list.sorted;
      list.items = [...list.items];
    });
    list.items = [3, 1];
    flush();
    expect(runs).toBe(2);
    stop();
  });

  it("keeps other getters settling when a selector's source throws as it is told", () => {
    const f = new Fragile();
    const other = new Parity();
    const isSelected = selector(() => f.checked);
    const seen: boolean[] = [];
    const stops = [
      effect(() => {
        try {
          isSelected(0);
        } catch {
          // its own error
        }
      }),
      effect(() => {
        seen.push(other.even);
      }),
    ];
    const errors = captureErrors(() => {
      f.n = 1;
      other.n = 1;
      flush();
    });
    expect(errors.length).toBeGreaterThan(0);
    other.n = 2;
    flush();
    expect(seen).toEqual([true, false, true]);
    for (const stop of stops) stop();
  });

  it("works a getter that threw before reading anything out again on the next read", () => {
    const u = new Unread();
    Unread.allowed = false;
    expect(() => u.value).toThrow("not yet");
    Unread.allowed = true;
    expect(u.value).toBe(0);
  });

  it("reports effects that keep changing each other's inputs instead of hanging", () => {
    const p = new PingPong();
    const stops = [
      effect(() => {
        p.b = p.a + 1;
      }),
      effect(() => {
        p.a = p.b + 1;
      }),
    ];
    const errors = captureErrors(() => {
      p.a = 100;
      flush();
    });
    expect(String(errors[0])).toContain("did not settle");
    for (const stop of stops) stop();
  });
});
