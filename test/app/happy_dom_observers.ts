// happy-dom 20.x, as the repository's root loads it, holds a MutationObserver's delivery function (the closure that
// queues its records) only through a WeakRef, and nothing else keeps it: after a garbage collection, which a loaded
// machine runs at any point, the observer silently never fires again, though its owner holds it and the node it
// observes is alive. A browser keeps an observer working while it observes a node, so this keeps the function for as
// long as its observer lives (happy-dom's window lists it until `disconnect()`), and a test fails only for what the
// framework does.
//
// happy-dom 21 and later keep the closure strongly, so this does nothing there; remove it, and its test, once the
// root's happy-dom is ^21. Only in happy-dom; in a browser the observer is already right.

const major = Number(/HappyDOM\/(\d+)/.exec(globalThis.navigator?.userAgent ?? "")?.[1] ?? NaN);
const happy = "happyDOM" in globalThis && major < 21;

if (happy) {
  const Native = globalThis.WeakRef;
  const kept = new WeakMap<object, object[]>();
  const proto = MutationObserver.prototype;
  const observe = proto.observe;
  proto.observe = function (this: MutationObserver, ...args: Parameters<MutationObserver["observe"]>) {
    const pinned: object[] = kept.get(this) ?? [];
    kept.set(this, pinned);
    // `observe` makes its WeakRef synchronously: hand it back a reference that holds what it is given.
    globalThis.WeakRef = class {
      constructor(target: object) {
        pinned.push(target);
        return new Native(target);
      }
    } as unknown as typeof WeakRef;
    try {
      return observe.apply(this, args);
    } finally {
      globalThis.WeakRef = Native;
    }
  };
}
