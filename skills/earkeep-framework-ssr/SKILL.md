---
name: earkeep-framework-ssr
description: Use when rendering @earkeep/framework pages on the server with @earkeep/framework-ssr, handing model state to the browser with Snapshot, fixing hydration mismatches, writing code that must not run on the server, or working with lazy element loading and the serverRender and lazyElements plugin options.
---

# Server rendering, hydration and lazy elements

Entry point: `earkeep-framework`. Docs: `ssr.html`. The renderer is the separate package `@earkeep/framework-ssr`; its own README covers its API.

Elements, services and models run unchanged on the server and in the browser. The server renders the page, writes model state into it, and the browser adopts the markup instead of drawing again. A template written as JSX (`.tsx`) is compiled to the same plan as an `html` template string, so it renders and hydrates exactly the same way: nothing below depends on the syntax.

## Rules for code that runs in both places

- **Constructors and top-level code run once per server, not per request** (SSR-10 and `ssr.html#concurrency`). Per-request work goes in a model's `start()`, or in the renderer's `setup(page)`. State at module top level is shared by every visitor: keep visitor state in models.
- **No layout on the server.** Sizes read there are zero. Keep `render()` independent of layout; measure in a `ref` callback or in `rendered()` (`ssr.html#missing-apis`).
- **Browser-only work is guarded** with `isServerRender()` from `@earkeep/framework`, and it runs again after hydration because `start()` runs in the browser too (SSR-12):

```ts
start() {
  if (isServerRender()) return;
  effect(() => this.tracker.identify(this.session.user?.id));
}
```

- Missing browser APIs have stand-ins that warn (`IntersectionObserver`, `matchMedia`, `requestAnimationFrame`, storages). Anything else throws, and the page is sent unrendered (SSR-3).

## Handing state to the browser

A model implements `Snapshot<T>`. After the render `snapshot()` is written into `<script id="earkeep-state">` keyed by overlay path and token; in the browser `restore(state)` runs right after construction and before `start()` (SSR-5, SSR-6). `start()` still runs, so set up listeners there and skip what was restored:

```ts
export class TodoModel implements OnStart, Snapshot<{ items: Todo[] }> {
  items: Todo[] = [];
  #restored = false;
  snapshot() { return { items: this.items }; }
  restore(state: { items: Todo[] }) { this.items = state.items; this.#restored = true; }
  async start(signal: AbortSignal) {
    if (!this.#restored) this.items = await this.api.list(signal);
  }
}
```

State must be JSON. A model without `Snapshot` loads again in the browser.

## Hydration

A view that connects with server-rendered children adopts them by walking the comment markers (SSR-7). While its ViewModel loads, the server markup stays (VW-12). In development a first render that would differ is reported as a hydration mismatch naming the element (SSR-8). To get that feedback, add `earkeepSsr()` from `@earkeep/framework-ssr/vite` next to `earkeep()`. Mismatches come from rendering something on the client that the server could not know: time, randomness, `matchMedia`, storages. Move such values behind `isServerRender()` or into `rendered()`.

Slotted content is not yet covered by server render tests; an element whose children are its server-rendered drawing takes no given content (`composition.html#given`).

## Lazy elements

By default only the root element is imported up front; each compiled template loads the elements it holds when first drawn, together with their services files (`ssr.html#lazy-elements`). `earkeep({ lazyElements: false })` loads all.

- A not-yet-loaded element renders empty, then upgrades in place. Code that reaches into a child right after render may find it not upgraded (SSR-15).
- Props set before the upgrade are applied in order before the first render (SSR-16, EL-3).
- Code that creates an element by tag must import its module itself: `await import("./SettingsView")` (SSR-17).
- An entry that appends the root itself names it with the plugin's `root` option so it and its services preload.

## Plugin options that change the build

`serverRender: false` leaves hydration, state handover and pending-task events out; such a build must not be prerendered and `earkeepSsr()` beside it is an error (SSR-13). Options: `tooling.html#options`.

## Common mistakes

- Reading `window` size, `localStorage` or `Date.now()` in `render()` and getting a mismatch.
- Opening sockets or timers in `start()` without the server guard: the render waits for every `start()` to finish (SSR-4) and gives up at its timeout (SSR-3).
- Keeping per-visitor data in a module variable.
- Expecting `restore()` to replace `start()`.
