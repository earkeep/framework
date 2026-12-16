---
name: earkeep-framework-reactivity
description: Use when state in an @earkeep/framework app does not update the page, when adding computed values, effect, watch, selector, flush or rendered(), or when deciding where state lives (model, ViewModel, element field).
---

# Reactivity

Entry point: `earkeep-framework`. Docs: `reactivity.html` (read with `scripts/doc.sh reactivity.html#<section>` from that skill).

## The model

Every class in the scanned sources (`include`, default `src/**/*.{ts,tsx}`) is made observable at build time. No base class, no decorator, no wrapper (RX-1). Whatever reads a field inside a tracking scope (a template part, `render()`, a getter, `effect`, `watch`) updates when the field changes by `Object.is`.

```ts
export class TodoModel {
  items: Todo[] = [];            // tracked; the array is tracked deeply (RX-3)
  loading = false;               // tracked
  readonly id = "todos";         // readonly primitive: plain, never changes (RX-4)
  get remaining() {              // cached; runs again only after a dependency changed (RX-2)
    return this.items.filter((t) => !t.done).length;
  }
  toggle(id: string) {
    const todo = this.items.find((t) => t.id === id);
    if (todo) todo.done = !todo.done;     // a deep write notifies readers
  }
}
```

Mutate in place (`push`, `todo.done = true`, `map.set`) or assign a new value; both notify. Plain objects, arrays, Maps and Sets are deep; instances of other classes are stored as they are and are observable only if their own class is scanned (RX-3). `this` is always the real instance, so `#private` fields and callbacks work (RX-5), but a `#` field is not reactive (RX-19).

## Where state goes

- Domain state and its loading: a **model**. Built once per overlay.
- What one screen shows and edits (a draft, a selection, an open flag): the **ViewModel**, with getters that adapt model state to display-ready values.
- Purely visual state of one control (menu open): a public field on the **UI element** (EL-5).
- Derived values: a **getter**, never a copied field that must be kept in sync.
- A ViewModel that only forwards each member to its model, with the screen's state kept in the model, is the passthrough antipattern (`antipatterns.html#passthrough-viewmodel`): move the screen's state into the ViewModel, have the model's commands answer what happened, and drop the model when the view needs nothing shared.

## Reacting outside templates

```ts
import { effect, watch, selector, flush } from "@earkeep/framework";

effect(() => tracker.identify(session.user?.id));                      // now and on every change
const stop = watch(() => todos.items.length, (n, before) => log(n, before));   // on change only
model.items = next; model.loading = false;                             // effects and views see both at once
```

- `effect` and `watch` run at once, then are queued by a write like renders: they run in a microtask, before the renders, or at `flush()` (RX-15, RX-9). Several writes in one go are seen once, so there is nothing to batch (RX-8). Right after a write, state an effect derives is not updated yet: read the source state, or `flush()`. Writes on either side of an `await` are seen separately; make the ones that belong together after it.
- Made in the synchronous part of a model's `start()`, they are disposed when the model stops (RX-16, LC-7). After an `await`, keep the returned dispose function and call it in `stop()`.
- Prefer reading another model's state in an `effect` or getter over waiting for an event: it is right whether the state arrived yet or not.
- `selector(() => this.selectedId)` returns `isSelected(key)`; in a long list only the old and new row update (RX-17).
- `flush()` is the one way to empty the queue: it runs the queued effects and renders now, for code that must see the DOM drawn first, such as before `showModal()`, and its promise resolves after one more pass a microtask later, for tests (`await flush()`). Template handlers already end with it (RX-12).
- `watch(read, on, { signal })` and `effect(fn, { signal })` are disposed when the signal aborts (LC-19); `every(ms, fn, signal)` and `after(ms, fn, signal)` are timers that end with it (LC-20). Use them with the signal of `start`, a ViewModel's `connected` or a view's `connected` (`lifecycle.html#lifetimes`).
- `rendered(vm, props)` runs after every draw and tracks nothing: read what it depends on in `render()` so a change draws again (RX-13, RX-14).

## When something does not update

1. The class is outside `include` (or the `filter` option leaves its file out), or comes from `node_modules`: its fields are not observable. Scan it or wrap the state in a scanned class.
2. The value is read outside any tracking scope, for example in a constructor or a setTimeout callback that copies it. Read it again where it is used.
3. A `readonly` primitive field was expected to change (RX-4). Drop `readonly`.
4. A mock the framework never saw (an object inside a mock ViewModel changed by a test) needs `mock({…})` from `@earkeep/framework/testing` (RX-18).
5. The state sits in a `#private` field: only fields become tracked, so a `#` field is plain storage, a reader of it never redraws, and in a model or ViewModel (not an element) a getter that reads nothing tracked, only `#` fields' values, is cached at its first value for good, setter or not (RX-19, `antipatterns.html#private-state`, the build refuses one that returns or tests only such fields once they are assigned to after construction, not an array changed in place: BLD-22). Use TypeScript `private` (or public) for anything a view, getter or effect reads; `#` only for what nothing reactive reads, a stopper or a handle.
6. A getter that returns a new array or object each time is a different value (by `Object.is`) every time its inputs change (RX-7). Return a primitive, or keep the instance, when readers should not redraw.

If none fits, read `reactivity.html#consistency` and `templates.html#compiled` (TPL-17, TPL-18) to see which scope the read happens in.

## Common mistakes

- Calling `structuredClone` or `postMessage` on observable data: it is a proxy. Copy the fields you need into a plain object first.
- Starting an `effect` in a constructor: nothing stops it. Use `start()`.
- Using a UI element's `effect`/`watch`: UI elements may not import the reactivity API (BLD-2). Move the logic to a ViewModel.
- Setting up a watcher in `rendered()` with `#stop ??= watch(…)`: use the view's `connected(vm, props, signal)` (LC-15, `antipatterns.html#hand-cleanup`).
- Collecting `watch` disposers in a field to call later: made in the synchronous part of `start()` they are the model's and are disposed for it (LC-7, RX-16); see `antipatterns.html#lifetimes`.
