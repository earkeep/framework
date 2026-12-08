import { describe, it, expect, beforeEach } from "vitest";
import { watch, effect, selector, batch } from "@earkeep/framework";
import { Counter, calls } from "../src/reactivity/counter";
import { Parity, Range } from "../src/reactivity/parity";
import { Board } from "../src/reactivity/board";
import { Directory } from "../src/reactivity/directory";
import { Loader, type DataSource } from "../src/reactivity/loader";
import { Circle, Closed, Either, Flexible, Holder, Temperature } from "../src/reactivity/shapes";
import { TodoModel } from "../src/todos/todo_model";
import { FakeTodoApi } from "../src/todos/testing/fake_todo_api";
import "./helpers";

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
  it("calls watch with the new and the previous value", () => {
    const counter = new Counter();
    const seen: [number, number][] = [];
    watch(
      () => counter.count,
      (value, previous) => seen.push([value, previous]),
    );
    counter.count = 1;
    counter.add(2);
    expect(seen).toEqual([
      [1, 0],
      [3, 1],
    ]);
  });

  it("runs watch synchronously, as in the docs example", () => {
    const todos = new TodoModel(new FakeTodoApi());
    const logged: number[] = [];
    const stop = watch(
      () => todos.items.length,
      (n) => logged.push(n),
    );
    todos.add("Buy milk");
    expect(logged).toEqual([1]);
    stop();
    todos.add("Write docs");
    expect(logged).toEqual([1]);
  });

  it("does not notify when the same value is assigned again", () => {
    const counter = new Counter();
    const seen: number[] = [];
    watch(
      () => counter.count,
      (n) => seen.push(n),
    );
    counter.count = 0;
    counter.count = 5;
    counter.count = 5;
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
    expect(seen).toEqual([]);
  });

  it("only calls watch when the watched expression changes", () => {
    const counter = new Counter();
    const seen: boolean[] = [];
    watch(
      () => counter.count > 2,
      (big) => seen.push(big),
    );
    counter.count = 1;
    counter.count = 2;
    counter.count = 3;
    counter.count = 4;
    counter.count = 0;
    expect(seen).toEqual([true, false]);
  });

  it("runs effect at once and again after every change", () => {
    const counter = new Counter();
    const { values } = record(() => counter.count);
    counter.increment();
    counter.increment();
    expect(values).toEqual([0, 1, 2]);
  });

  it("stops an effect when disposed", () => {
    const counter = new Counter();
    const { values, dispose } = record(() => counter.count);
    dispose();
    counter.increment();
    expect(values).toEqual([0]);
  });

  it("tracks only what the last run read", () => {
    const counter = new Counter();
    const runs: string[] = [];
    effect(() => {
      runs.push(counter.count > 0 ? `step ${counter.step}` : "zero");
    });
    counter.step = 2; // not read yet
    expect(runs).toEqual(["zero"]);
    counter.count = 1;
    counter.step = 3;
    counter.count = 0;
    counter.step = 4; // no longer read
    expect(runs).toEqual(["zero", "step 2", "step 3", "zero"]);
  });

  it("keeps instances independent", () => {
    const a = new Counter();
    const b = new Counter();
    const { values } = record(() => a.count);
    b.increment();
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
    counter.count = 1;
    counter.step = 10;
    expect(seen).toEqual(["1x9"]);
  });
});

describe("getters are cached computed values", () => {
  it("computes once for several reads and again only after a change", () => {
    const counter = new Counter();
    const { values } = record(() => counter.doubled);
    expect(counter.doubled).toBe(0);
    expect(counter.doubled).toBe(0);
    expect(calls.doubled).toBe(1);
    counter.count = 2;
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
    counter.count = 2;
    expect(values).toEqual([0, 4, 8]);
    expect(calls.quadrupled).toBe(3);
  });

  it("tracks through to another model", () => {
    const todos = new TodoModel(new FakeTodoApi());
    const remaining = () => todos.items.filter((t) => !t.done).length;
    const { values } = record(remaining);
    todos.add("a");
    todos.add("b");
    todos.toggle(todos.items[0].id);
    expect(values).toEqual([0, 1, 2, 1]);
  });

  it("supports a setter next to the getter", () => {
    const t = new Temperature();
    const { values } = record(() => t.fahrenheit);
    t.fahrenheit = 212;
    expect(t.celsius).toBe(100);
    t.celsius = 0;
    expect(values).toEqual([32, 212, 32]);
  });
});

describe("getters tell their readers only of a change", () => {
  it("does not rerun an effect when a getter's inputs change but its value does not", () => {
    const parity = new Parity();
    const { values } = record(() => parity.even);
    parity.n = 2;
    parity.n = 4;
    expect(values).toEqual([true]);
    parity.n = 5;
    expect(values).toEqual([true, false]);
  });

  it("stops at an unchanged getter in a chain of them", () => {
    const parity = new Parity();
    const { values } = record(() => parity.label);
    parity.n = 2;
    expect(values).toEqual(["even"]);
    parity.n = 3;
    expect(values).toEqual(["even", "odd"]);
  });

  it("works a getter out once the batch's writes are done, never from half of them", () => {
    const range = new Range();
    const { values } = record(() => range.width);
    batch(() => {
      range.lo = 5;
      range.hi = 10;
    });
    expect(values).toEqual([0, 5]);
  });

  it("still gives a getter read during a batch its value at that moment", () => {
    const parity = new Parity();
    const seen: boolean[] = [];
    const { values } = record(() => parity.even);
    batch(() => {
      parity.n = 1;
      seen.push(parity.even);
      parity.n = 2;
    });
    expect(seen).toEqual([false]);
    // Its readers saw `true` before the batch and `true` after it: nothing to tell.
    expect(values).toEqual([true]);
  });

  it("works out a getter nothing follows when it is next read", () => {
    const parity = new Parity();
    expect(parity.even).toBe(true);
    parity.n = 3;
    expect(parity.even).toBe(false);
  });

  it("leaves a getter whose last reader went away during the batch to be worked out when read", () => {
    const parity = new Parity();
    const { values, dispose } = record(() => parity.even);
    batch(() => {
      parity.n = 1;
      dispose();
    });
    expect(values).toEqual([true]);
    expect(parity.even).toBe(false);
  });
});

describe("the real instance", () => {
  it("keeps `this` the real instance, so #private fields and arrow functions work", () => {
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
    circle.name = "circle";
    expect(values).toEqual(["shape(1) 3", "shape(2) 13", "circle(2) 13"]);
  });

  it("does not wrap class instances stored in fields", () => {
    const holder = new Holder();
    const child = holder.child;
    expect(holder.child).toBe(child);
    expect(child).toBeInstanceOf(Counter);
    const { values } = record(() => holder.child.count);
    child.increment();
    holder.child = new Counter();
    expect(values).toEqual([0, 1, 0]);
  });

  it("leaves other built-ins such as Date alone, and tracks replacing them", () => {
    const holder = new Holder();
    const { values } = record(() => holder.when.getTime());
    holder.when = new Date(1000);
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
  });

  it("tracks push, and getters that filter the array", () => {
    const { values } = record(() => `${board.cards.length}/${board.open.length}`);
    board.add("a");
    board.add("b");
    expect(values).toEqual(["0/0", "1/1", "2/2"]);
  });

  it("tracks changes to objects inside the array", () => {
    const a = board.add("a");
    board.add("b");
    const { values } = record(() => board.open.map((c) => c.title).join(","));
    board.complete(a.id);
    board.cards[1].title = "B";
    expect(values).toEqual(["a,b", "b", "B"]);
  });

  it("notifies once for a mutation that moves many items, and returns observable items", () => {
    ["a", "b", "c", "d"].forEach((t) => board.add(t));
    const { values } = record(() => board.titles);
    board.cards.splice(0, 1);
    board.cards.push(...["e", "f", "g"].map((title, i) => ({ id: 50 + i, title, done: false, labels: [] })));
    expect(values).toEqual(["a,b,c,d", "b,c,d", "b,c,d,e,f,g"]);
    const [removed] = board.cards.splice(0, 1);
    const popped = board.cards.pop()!;
    const seen: string[] = [];
    effect(() => void seen.push(`${removed.title}/${popped.title}`));
    removed.title = "B";
    popped.title = "G";
    expect(seen).toEqual(["b/g", "B/g", "B/G"]);
    expect(board.cards.reverse()).toBe(board.cards);
  });

  it("tracks pop, shift, unshift and splice", () => {
    ["a", "b", "c", "d"].forEach((t) => board.add(t));
    const { values } = record(() => board.titles);
    board.cards.pop();
    board.cards.shift();
    board.cards.unshift({ id: 99, title: "z", done: false, labels: [] });
    board.cards.splice(1, 1, { id: 100, title: "y", done: false, labels: [] });
    expect(values).toEqual(["a,b,c,d", "a,b,c", "b,c", "z,b,c", "z,y,c"]);
  });

  it("tracks sort and reverse", () => {
    ["b", "c", "a"].forEach((t) => board.add(t));
    const { values } = record(() => board.titles);
    board.cards.sort((x, y) => x.title.localeCompare(y.title));
    board.cards.reverse();
    expect(values.at(-2)).toBe("a,b,c");
    expect(values.at(-1)).toBe("c,b,a");
  });

  it("tracks index assignment and length assignment", () => {
    ["a", "b", "c"].forEach((t) => board.add(t));
    const { values } = record(() => board.titles);
    board.cards[1] = { id: 7, title: "B", done: false, labels: [] };
    board.cards.length = 1;
    expect(values).toEqual(["a,b,c", "a,B,c", "a"]);
  });

  it("tracks an item read by index", () => {
    board.add("a");
    const { values } = record(() => board.cards[0]?.title);
    board.cards[0].title = "A";
    board.cards.splice(0, 1);
    expect(values).toEqual(["a", "A", undefined]);
  });

  it("tracks nested arrays", () => {
    const { values } = record(() => board.grid[0][1]);
    board.grid[0][1] = 5;
    board.grid[1][0] = 9; // not read
    board.grid[0] = [1, 2];
    expect(values).toEqual([0, 5, 2]);
  });

  it("tracks arrays inside objects inside arrays", () => {
    const card = board.add("a");
    const { values } = record(() => board.cards[0].labels.join("+"));
    board.cards[0].labels.push("x");
    board.cards[0].labels.push("y");
    expect(values).toEqual(["", "x", "x+y"]);
    expect(card.labels).toEqual(["x", "y"]);
  });

  it("tracks iteration with for…of, find, some and every", () => {
    board.add("a");
    const { values } = record(() => {
      const titles: string[] = [];
      for (const card of board.cards) titles.push(card.title);
      return `${titles.join()}|${board.cards.find((c) => c.done)?.title ?? "-"}|${board.cards.some((c) => c.done)}|${board.cards.every((c) => c.done)}`;
    });
    board.complete(1);
    board.add("b");
    expect(values).toEqual(["a|-|false|false", "a|a|true|true", "a,b|a|true|false"]);
  });

  it("tracks replacing the whole array", () => {
    board.add("a");
    const { values } = record(() => board.titles);
    board.cards = [{ id: 5, title: "new", done: false, labels: [] }];
    board.cards.push({ id: 6, title: "newer", done: false, labels: [] });
    expect(values).toEqual(["a", "new", "new,newer"]);
  });

  it("keeps identity stable across reads", () => {
    board.add("a");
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
    expect(JSON.parse(JSON.stringify(board.cards))).toEqual([{ id: 1, title: "a", done: false, labels: [] }]);
    expect([...board.cards].map((c) => c.title)).toEqual(["a"]);
  });

  it("does not notify for a mutation that changes nothing", () => {
    board.add("a");
    const { values } = record(() => board.titles);
    board.cards[0].title = "a";
    expect(values).toEqual(["a"]);
  });
});

describe("plain objects", () => {
  it("tracks nested properties", () => {
    const board = new Board();
    const { values } = record(() => board.meta.owner.name);
    board.meta.owner.name = "Grace";
    board.meta.owner = { name: "Linus" };
    board.meta.title = "unrelated";
    expect(values).toEqual(["Ada", "Grace", "Linus"]);
  });

  it("tracks keys that are added and deleted", () => {
    const board = new Board();
    const { values } = record(() => Object.keys(board.meta.extra).join(","));
    board.meta.extra.color = "red";
    board.meta.extra.size = "L";
    delete board.meta.extra.color;
    expect(values).toEqual(["", "color", "color,size", "size"]);
  });

  it("tracks the `in` operator and missing keys", () => {
    const board = new Board();
    const { values } = record(() => ("color" in board.meta.extra) + ":" + (board.meta.extra.color ?? "none"));
    board.meta.extra.color = "red";
    expect(values).toEqual(["false:none", "true:red"]);
  });
});

describe("Map and Set", () => {
  it("tracks set, get, has, delete and size on a Map", () => {
    const dir = new Directory();
    const { values } = record(() => `${dir.size}:${dir.people.has("a")}:${dir.people.get("a")?.name ?? "-"}`);
    dir.people.set("a", { name: "Ada" });
    dir.people.set("b", { name: "Bob" });
    dir.people.delete("a");
    dir.people.clear();
    expect(values).toEqual(["0:false:-", "1:true:Ada", "2:true:Ada", "1:false:-", "0:false:-"]);
  });

  it("tracks iteration over a Map, and objects stored in it", () => {
    const dir = new Directory();
    dir.people.set("a", { name: "Ada" });
    const { values } = record(() => dir.names);
    dir.people.set("b", { name: "Bob" });
    dir.people.get("a")!.name = "Zed";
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
    expect(values).toEqual(["|0", "x=X|1"]);
  });

  it("tracks add, delete, has and iteration on a Set", () => {
    const dir = new Directory();
    const { values } = record(() => `${[...dir.tags].join()}|${dir.tags.has("b")}|${dir.tags.size}`);
    dir.tags.add("a");
    dir.tags.add("b");
    dir.tags.add("b"); // already there
    dir.tags.delete("a");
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
    expect(values).toEqual(["idle:0", "loading:0"]);
    await done;
    expect(values).toEqual(["idle:0", "loading:0", "loading:2", "done:2"]);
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
    await loader.load();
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
    extended.extra = 6;
    expect(seen).toEqual(["1/1/5", "2/1/5", "2/1/6"]);
    expect(Object.keys(extended)).toEqual(["base", "extra"]);
  });

  it("observes instances whose fields have other names", () => {
    const left = new Either("left");
    const right = new Either("right");
    const seen: number[] = [];
    effect(() => void seen.push(left.left + right.right));
    right.right = 5;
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
    expect(runs).toBe(2);
    counter.increment();
    expect(runs).toBe(2);
  });
});

describe("selector", () => {
  it("notifies only what asked about the previous or the new key", () => {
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
    expect(shown).toEqual([false, true, false, false]);
    expect(runs).toEqual([2, 2, 1, 1]);
    counter.increment();
    counter.increment();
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
    counter.increment();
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
    expect(seen).toBe(true);
  });
});
