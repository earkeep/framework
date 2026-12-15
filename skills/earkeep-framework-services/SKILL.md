---
name: earkeep-framework-services
description: Use when wiring dependencies in an @earkeep/framework app: writing a ViewModel implementation or model, a *.services.ts file, a @container declaration, provide(), Props, Lazy, Factory, Started, eager services, OnStart/OnStop/Snapshot hooks, fixing a build error about Needs or missing providers, or a dependency cycle thrown at run time.
---

# Services, the container and lifecycle

Entry point: `earkeep-framework`. Docs: `services.html` and `lifecycle.html`.

## What goes where

| Piece | Rule |
|---|---|
| ViewModel interface | Lives with the view. Display-ready fields and commands, nothing about data sources, and nothing the view does not use: the build checks it (VW-13). |
| ViewModel implementation | A class that `implements` the interface. Constructor parameters are its dependencies, resolved by type (DI-1, DI-2). |
| Model | Any class. Side effects only in `start()`, undone in `stop()`. |
| Services file | `*.services.ts`: exports classes and functions only (the build checks that). Views never import it: a convention, nothing checks it (DI-3). |
| `@container<Provides, Needs>()` | On every view element (DI-4). |

```ts
// todo_app.services.ts
export { TodoAppViewModel } from "./todo_app_view_model";
export { TodoModel } from "./todos/todo_model";
export { TodoListViewModel } from "./todos/todo_list_view_model";
export const settings = (config: Config): Settings => loadSettings(config);   // function: return type is the token

// todo_app.ts
@container<[typeof import("./todo_app.services.ts")], [TodoApi]>()
export class TodoApp extends ViewElement<TodoAppViewModel> { … }
```

- **Provides**: `typeof import("./x.services.ts")`, `typeof SomeClass`, `typeof someFunction`.
- **Needs**: exactly what the view takes from above: its own ViewModel when it provides none, what its provided services take, and what views in its template need (DI-5).
- Do not work Needs out by hand. Run `npx earkeep needs` and paste the printed line; it also says why each entry is needed.

## ViewModel per view and per element

A ViewModel without `Props` is built once per overlay and shared, so a view that is moved or redrawn keeps its state (VW-5). A row needs its own: add `Props<P>` to the constructor.

```ts
import type { Props } from "@earkeep/framework";
import type { TodoItemViewModel as ViewModel, TodoItemProps } from "./todo_item";

export class TodoItemViewModel implements ViewModel {
  constructor(private props: Props<TodoItemProps>, private todos: TodoModel) {}
  get title() { return this.props.todo.title; }
  toggle() { this.todos.toggle(this.props.todo.id); }
}
```

Props are observable, so the same ViewModel sees a new `todo` (VW-8). A service that several views share must not take `Props` (DI-11). Constructors have no side effects; they only store dependencies.

## Overlays

A view with something in `Provides` gets an overlay when it connects: instances are built on first use, once per overlay, in the nearest providing view above the asker (DI-9, DI-10). The overlay is disposed after the view leaves the page and survives a move (LC-10). Put state of one editor, tab or dialog in that view's own services file so closing it drops the state.

## Boundaries and outside suppliers

- The app's entry supplies what only it has (the backend, options) with `provide<Backend>(document.body, api)` before the root element is added (DI-16). The root view may need only those, listed in the plugin's `boundaries` option (DI-17).
- `provide(view, ViewClass, vm)` answers one view element with a ViewModel made by whoever creates it (DI-18). That ViewModel is named in the plugin's `external` option and is not listed in views above (`services.html#provide-vm`).

## Constructor parameter kinds

| Parameter | Gives |
|---|---|
| a class or interface | the shared instance |
| `Props<P>` | the asking element's props (VW-7) |
| `Lazy<T>` | `get()` builds on first use; breaks a cycle; orders no starts (DI-19) |
| `Factory<T, P>` | `create(props)` builds a new `T` per call (DI-20) |
| `Started<T>` | `.instance` and `.started`, a promise for its `start()` (DI-21, LC-3) |

A class with `static eager = true` is built and started when its overlay is ready, though nothing asks (DI-22). A string or number parameter cannot be resolved and is a build error (DI-2): wrap config in a class or a function service.

## Lifecycle hooks

`OnStart.start(signal)`, `OnStop.stop()`, `Snapshot.snapshot()/restore()` on any service; `OnConnect.connected(signal)` and `OnDisconnect.disconnected()` on ViewModels (`lifecycle.html#hooks`). The ViewModel's signal aborts as `disconnected()` is called (LC-14): `watch(…, { signal })`, `every`, `after` and listeners given it need no `disconnected()`.

- `start()` runs as the service is built, after the `start()` of its constructor dependencies was called, not after it finished (LC-1, LC-2). To wait for completion inject `Started<T>`; usually reading state in a getter or `effect` is simpler and always right.
- Pass `signal` to `fetch` and similar: disposing the overlay aborts it, also mid-start (LC-5). Hand it to your own methods too (`start(signal) { void this.startUp(signal); }`) and to `every(ms, fn, signal)` and `after(ms, fn, signal)` (LC-20): timers then end with the overlay.
- `stop()` runs in reverse build order, awaited one at a time, only for services that started (LC-6). Close sockets, timers and listeners there.
- `effect` and `watch` made before the first `await` in `start()` are disposed for you (LC-7); later ones need their dispose in `stop()`.
- An instance a constructing function hands out under a second token is started and stopped once, by the overlay that built it (LC-13).
- A failing `start()` is reported and the rest carry on (LC-4).

## Build errors, and what to change

| Error says | Do |
|---|---|
| view has no `@container` (DI-4) | add the line from `npx earkeep needs` |
| Needs wrong (DI-5) | replace the list with the printed one |
| two services fit one need, or a service exported by two services files (DI-6) | keep one implementation per interface on that path |
| parameter nothing can resolve (DI-2) | make it a class, interface, or function service |
| root needs more than boundaries (DI-17) | provide it from a view below the root, or add it to `boundaries` |

`tooling.html#checks` lists all of them. `VW-2` is the run-time twin: a connecting view with no provider throws, naming the token.

A dependency cycle is not a build error: the overlay throws it when it builds the services (DI-7), naming the chain and the edge where to inject `Lazy<T>` (the type that edge asked for).

## Common mistakes

- Importing the services file or the ViewModel class in a view: only the interface is imported, as a type.
- Creating a model with `new` inside a ViewModel instead of taking it as a constructor parameter.
- Fetching in a constructor: the test or story cannot decide when it runs. Use `start()`.
- Two ViewModels that implement one interface on the same path (DI-6).
- Hand-kept lifetimes (`#stops` arrays, timers nothing clears, a `start()` that ignores its signal): see `antipatterns.html#lifetimes` and `#signal` (LC-5, LC-7).
