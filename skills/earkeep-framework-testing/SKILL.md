---
name: earkeep-framework-testing
description: Use when writing or fixing tests for code built on @earkeep/framework: ViewModels and models as plain classes, wired views with container() or mount(), fake() and testServices, composeStories, flush, mock, or choosing between happy-dom and a browser test.
---

# Testing

Entry point: `earkeep-framework`. Docs: `testing.html`. Everything below imports from `@earkeep/framework/testing` and must run through Vite with the plugin (Vitest), because the plugin's manifest decides what a view reaches (`testing.html#fake-by-default`).

Views written as JSX (`.tsx`) are tested exactly like views written with `html` strings: the plugin compiles both to one plan, so `mount()`, `container()` and the stories take either, and a test reads the DOM, never the syntax.

## Pick the cheapest level that can fail

1. **Plain classes** for logic. Models and ViewModels are observable without the framework running (RX-5), so use `new`:

```ts
const todos = new TodoModel(fakeApi);
await todos.start(new AbortController().signal);
const vm = new TodoListViewModel(todos);
vm.draft = "Buy milk";
vm.add();
expect(vm.remaining).toBe(1);
```

   `effect`, `watch` and getters work here too.

2. **`container(View, entries)`** for wiring without DOM views. It returns at once with `{ get, settle, dispose }`:

```ts
import { container, mount, fake, testServices } from "@earkeep/framework/testing";
import * as app from "./todo_app.services";

const shared = testServices({ real: [app], fakes: [fake<TodoApi>(fakeApi)] });

const tree = container(TodoApp, { services: [shared] });
await tree.settle();
expect(tree.get(TodoModel).items).toHaveLength(1);
tree.dispose();
```

3. **`mount(View, entries, parent?)`** puts the element in the page and resolves once settled: `const { element, dispose } = await mount(TodoList, { services: [shared], props: { … } })`. Assert on `element.textContent` or queries; call `dispose()` at the end.

4. **Stories as fixtures**: `composeStories(import * as stories)` returns one function per story that mounts it as the gallery would: `(await WithItems()).querySelectorAll("x-todo-item")`.

## Real services, fake by default

`entries` is `{ real, fakes, services, props }`. Everything the view reaches must be real or faked (TST-3):

- `real` lists what runs: a class, a function or a whole services module.
- `fake<TodoApi>({ list: async () => [] })` replaces an interface. `fake(OriginalClass, replacement)` replaces a class or function.
- A missing service is an error naming the chain from the view to its production provider. An entry nothing reaches is an error too, so trim lists, or share a `testServices(...)` set, which is trimmed for you.
- An own entry wins over a shared one, so a test overrides one fake locally.

## Other helpers

- `flush()` (from `@earkeep/framework`, not `/testing`) runs the queued effects, watches and re-renders; `await flush()` after changing state from test code and before asserting on the DOM or on what an effect or watch did (TST-6, RX-12).
- `mock({ … })` makes a plain object observable in place, for a mock a test changes after handing it over (RX-18). A story's `vm` or a fake you pass is observable already.
- `tree.get(Class)` reads what the tree built, so you can assert on a model after driving the view.

## Which environment

Logic, wiring and most rendering run in happy-dom. Anything that depends on real browser behavior (focus, selection, `beforeinput`, layout, dialogs in the top layer) goes in a `*.browser.test.ts` run by Vitest browser mode with Playwright (`testing.html#browser`). Write the browser test first when fixing such a bug, and confirm it fails on the broken code.

## Common mistakes

- Asserting before async work finished: `await tree.settle()` or `await flush()` first.
- Forgetting `dispose()`: the overlay keeps running its services and timers into the next test.
- Mocking by editing `.items` on a plain object that is passed to a view without `mock()` or a story.
- Testing a ViewModel through a mounted view when `new` would do.
- Running the test outside Vite (plain Node), where `fake<T>()` has no plugin to read its type.
