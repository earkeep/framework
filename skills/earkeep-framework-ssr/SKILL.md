---
name: earkeep-framework-ssr
description: Use when rendering @earkeep/framework pages on the server with @earkeep/framework/ssr, handing model state to the browser with Snapshot, fixing hydration mismatches, writing code that must not run on the server, or working with lazy element loading and the serverRender and lazyElements plugin options.
---

# Server rendering, hydration and lazy elements

Entry point: `earkeep-framework`. Docs: `ssr.html`. The renderer is `@earkeep/framework/ssr`, in `src/ssr/`.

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

A view that connects with server-rendered children adopts them by walking markers that resuming places from the host's script; markers in the page's HTML are not adopted (SSR-26). While its ViewModel loads, the server markup stays (VW-12). In development a first render that would differ is reported as a hydration mismatch naming the element (SSR-8). To get that feedback, add `earkeepSsr()` from `@earkeep/framework/ssr/vite` next to `earkeep()`. Mismatches come from rendering something on the client that the server could not know: time, randomness, `matchMedia`, storages. Move such values behind `isServerRender()` or into `rendered()`.

A light-DOM element with slots is not adopted: hydrating, it takes what its slots showed back as given, with the nodes' identity, and draws again around them (SL-11, `composition.html#slots-server`). What the server held out of every slot never reaches the browser.

## Resumable pages

Every server render writes a resumable page (`ssr.html#resume`), and nothing has to be defined for it: the build generates the tables and the runtime entry (BLD-19 to BLD-21). The dev plugin and `earkeep-ssr --client <dir>` find them; a renderer made in code gets `createRenderer({ build })`, `build` being the client build's `earkeep-resume.json` (imported as JSON, or `readResumeBuild(dir)` from `ssr/node`); without one a render fails. The markup has no markers (SSR-23); each host that drew a template ends with one `application/earkeep+json` script of one-character keys and integers (SSR-24) that says where its parts are; no element module loads until an event reaches a host, a `wake` attribute asks (`load`, `idle`, `visible`, SSR-34), and then the event is replayed once (SSR-28).

- The tables (`{ v, tags }`) are `virtual:earkeep/resume-tables`, and the runtime entry `virtual:earkeep/resume` calls `configureResume({ tables, load })` and exports `wake` (`@earkeep/framework/resume`): both generated, never written by hand. The plugin puts the entry in the page; the renderer adds a second `<script>` for it only for a host that wakes by itself when the page does not load it. A tag missing from the tables makes that host stale (SSR-26).
- Every event a template of an element's module binds is heard while the host sleeps: the build lists those beyond the bootstrap's ten in `tables.events` (the ones some template binds with `.prevent` also in `tables.blocking`: the only ones listened for without `passive`) and the bootstrap listens for them too; one of them wakes only a host whose script lists it (`t`). A name outside `[a-z][a-z0-9_.:-]*` is left out with a warning and its host wakes on load. A host wakes on load only for a spread's type no template binds, a non-composed event (`change`, `toggle`, `slotchange`…) inside a shadow root no described host drew into, or a closed shadow root and the hosts inside it (BLD-18; their parts are under `o`, SSR-26; before the module loads, a link or a form inside a closed root does its default action, and an element with a closed root must not call `attachInternals()` itself); every modifier is kept, `.stop` and `.prevent` (with `.self`) act before the code loads, and the replay runs the handlers. A `@document:`/`@window:` listener does not wake its host on load either: the script lists it under `d`, the bootstrap (which hears the document and the window) wakes the host for an event that reaches there, and the runtime calls that host's handlers directly with the original event, once, in client-render order (a `.capture` listener at capture, any other only for an event that reaches the document or the window on its way up, a non-bubbling one never), never dispatching it again; an event waits for every host it woke, then its calls go by phase across all of them (all captures, the elements, all bubbles), and the element handlers the original did not reach (a sleeping `.stop` stops it at the window) run in the dispatch again by a record of what ran, not by time; a listener held behind an earlier event still applies its `.prevent` at once, and a host that left the page before its event's turn is not called; the handler runs late, so `preventDefault()` in it is too late (use `.prevent`), and `.stop` or `.prevent.self` on one wakes the host on load (SSR-26, BLD-18). `ref`, spread and `selectedValues` need nothing in the script. Ranges are free: a list, a branch or an item may begin or end with text, hold comments, have parts in any element, and differ item to item; unsafe HTML is adopted and a node you made replaces the server's nodes in its range at the wake (SSR-25). Rows a template writes directly in a `<table>` (BLD-16) are put in the `<tbody>` a parser would make (`b` on the range) and unwrapped by the browser after marking, so they resume. A `.prevent` on an event inside a repeat item or a branch is listed in the script by its path, so it holds before the code loads. A light-DOM host left stale never wipes the children it was given: the host whose template gave them is drawn again too (and so on upward), or, when the page gave them, the host is sent as only those (a `u` script).
- The head bootstrap needs a CSP hash: `await bootstrapHash(entry, tables)` (SSR-31), `tables` being the build's (`build.tables`). Its base is at most 2 KB (SSR-30; the build's events add their names): changing it means counting bytes, and the test says so.
- The renderer's `check` re-parses the output in development (SSR-27): fix a failure by looking at the host's script, not by turning the check off.
- `stream` adds `RenderResult.chunks` and the handler streams them; the state splits into `earkeep-state`, `earkeep-state-2` (SSR-32, SSR-35). The render has finished before the cut.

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
