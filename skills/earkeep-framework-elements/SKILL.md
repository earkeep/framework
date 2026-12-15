---
name: earkeep-framework-elements
description: Use when writing or editing an @earkeep/framework UIElement or ViewElement, an html template or a JSX (.tsx) template, props, attributes, events, conditionals, repeat lists, refs, class and style, spread, rest props, slots or shadow DOM, or when a template binding fails the build.
---

# Elements and templates

Entry point and mental model: `earkeep-framework`. Docs: `scripts/doc.sh <page.html#section>` there.

## Pick the kind

- **UIElement<Props>**: draws only its props. Buttons, chips, inputs. `render(props)`. May keep local UI state in public fields (`open = false`). Cannot import models, ViewModels or `watch`/`effect`/`selector` (BLD-2).
- **ViewElement<VM, Props?>**: draws a ViewModel interface. `render(vm, props)`. Needs a `@container` line (DI-4; see `earkeep-framework-services`).

```ts
import { UIElement, html } from "@earkeep/framework";

export interface TagChipProps { label: string; removable?: boolean }

export class TagChip extends UIElement<TagChipProps, { remove: void }> {
  render({ label, removable }: TagChipProps) {
    return html`
      <span class="tag">
        ${label}
        ${removable ? html`<button @click=${this.dismiss}>×</button>` : null}
      </span>
    `;
  }

  private dismiss() {
    this.emit("remove");
  }
}
```

Use it by tag anywhere: `<x-tag-chip .label=${tag.name} removable @remove=${tag.remove}></x-tag-chip>`. Never import a component to use it, never call `customElements.define`.

A view element with a ViewModel interface:

```ts
@container<[], [TodoItemViewModel]>()
export class TodoItem extends ViewElement<TodoItemViewModel, { todo: Todo }> {
  render(vm: TodoItemViewModel) {
    return html`<label class=${{ done: vm.done }}>
      <input type="checkbox" .checked=${vm.done} @change=${vm.toggle}> ${vm.title}
    </label>`;
  }
}
```

## Events an element sends

Declare them as the last type parameter, a type alias of name to `detail` type (`void` for none, no `ek-` or other prefix, native names such as `close` refused): `UIElement<Props, { pick: string; back: void }>`, `ViewElement<VM, Props, Events>`. Never `new CustomEvent` and `dispatchEvent` by hand in an element that can declare.

- `this.emit("pick", id)` sends a `CustomEvent` that bubbles, is cancelable and composed like `click`; the third argument overrides them (`this.emit("back", undefined, { bubbles: false })`). It returns what `dispatchEvent` returns. A wrong name or detail is a type error (EL-11, EL-12).
- `@click=${this.emits("back")}` (`on:click={this.emits("pick", i.id)}` in JSX) is the listener for a markup button: a call, so it is passed as it is, and the new function each render replaces the handler without adding a listener (EL-13). The detail is fixed when it is made; to send something read from the event, write a method that calls `this.emit`.
- The parent writes `@pick=${(e: CustomEvent<string>) => …}` or `on:pick={(e) => e.detail}`; an event with no detail has `null` for it (`CustomEvent<null>`). On an element that declares events a handler for another event is an error, and so is a name that no element declares and the DOM lacks (a build error in `html` and in JSX alike; the JSX types give such a name an `any` event, so the build is what catches a misspelling). A name some other element declares is taken, as an event bubbles up from descendants (EL-14, BLD-6). An element that declares none takes any name. Details in `first_element.html#declared-events`.
- Events bubble by default, so an element that hears its child's `act` and emits `act` again delivers it twice to its ancestors: drop the re-dispatch, or emit with `{ bubbles: false }`. A same-named nested event also reaches the parent's handler typed with the outer detail, so declare one detail per name.

## Tags and props

- The tag is the class name in kebab case with the plugin prefix (default `x`); a trailing `View` or `Element` is dropped (EL-6). Do not write `static tag` unless the name must differ.
- Each key of the props type is a property; `string`, `number` and `boolean` props are also kebab-case attributes (EL-1, EL-2). Objects go in with `.prop=${value}`.
- Defaults are destructuring defaults: `render({ open = true })`.
- A view's per-element ViewModel reads props through `Props<P>` (see the services skill), not through the view.
- Components render into light DOM. Scope CSS by tag name or `@scope (x-name)` (EL-8).

## Template syntax

| Write | Meaning |
|---|---|
| `${v}` | child content, always escaped (TPL-1) |
| `attr=${v}`, `class="a ${b}"` | attribute; `null` or `undefined` removes it (TPL-2) |
| `.prop=${v}` | property: objects, props of components, `.value`, `.checked` |
| `?attr=${bool}` | boolean attribute |
| `@event=${fn}` | event handler, `fn(event)`; a method path (`this.save`, `vm.save`) is called on its object (TPL-21) |
| `bind=${vm.draft}` | two-way: the build picks the property, event and conversion from the element and the path's type (`input`, `textarea`, `select`, `details`, an element with `value` + `input`); the path must be assignable (BLD-8 to BLD-12, `templates.html#bind`) |
| `<li ${spread(record)}>` | a record in attribute position: attributes, `.props`, `?bools`, `@events` (TPL-22 to TPL-24) |
| `@document:keydown=${fn}`, `@window:…` | listener that lives while this part is drawn (TPL-9) |
| `ref=${r}` | `createRef()` object or a callback called with the element, then `null` |

Rules that save a debugging session:

- Conditions are `?:`, `&&` or an early return. `choose(value, { a: () => … })` switches over a string. There is no `when`/`if` helper (`templates.html#conditions`).
- Lists: ``repeat(vm.items, (t) => t.id, (t) => html`<li>${t.title}</li>`)``. Keys unique and stable (TPL-14). A `.map()` array is matched by position and is only for short, replaced-whole lists (TPL-15).
- Helpers are `unsafeHTML`, `unsafeSVG`, `spread`, `choose`, `repeat`. `class=${["a", cond && "b", { c: on }]}` and `style=${{ fontSize: "12px" }}` take arrays and objects directly (TPL-20). For your own, write a function returning `html`; once it needs state or logic, make a component.
- An inline `<script>`, `<style>`, `<textarea>` or `<title>` cannot hold a binding, and `<p ${x}>` is not allowed (BLD-5).
- `class` takes a string, an array or an object, `style` a string, an array or an object (TPL-20); there is no `classMap`.
- A record of attributes, props or listeners goes in the tag as `${spread(record)}` or `${record}`; the later of a spread and a binding wins, and the tag's own `class`/`style` come back when the spread drops its own (TPL-23); a spread's `@click` and a later `@click` both run (TPL-24). `ref=${spread(...)}` is gone.
- `props.rest` (`render(props: P & RestProps)`) holds the attributes and properties the element does not declare; hand them on with `${spread(props.rest)}`; `id` is not in it, and the record is one object for the element's life (EL-9, EL-10).
- A handler's changes are drawn before the event ends (TPL-8). Bubbling events share one delegated listener, so a native listener on an ancestor runs first (TPL-7).
- Listener modifiers go after the event name: `@submit.prevent=${vm.save}`, `@click.stop`, `@click.self`, `@document:pointerdown.capture=${…}`, `@wheel.passive`, in any order (JSX: `on:submit$prevent`, `on:click$prevent$stop`, `document:pointerdown$capture`). The set is closed (no `.once`, no key names: check the key in the handler). `.capture` and `.passive` give the part its own listener instead of the delegated one. An unknown, repeated or empty modifier, `.passive` with `.prevent`, or a listener with no event name, is a build error (TPL-27, BLD-7). A stop in the delegated walk (`.stop` or a plain `stopPropagation()`) also keeps the template's own `@document:` listeners of that event from running, whichever was bound first, so a click-outside `@document:click` does not hear a click a button stopped; `.prevent` makes the listener non-passive; a spread key takes them as the tag does (`...{ "@click.prevent": fn }`, a bad combination throws when rendered; `@document:` and `@window:` listeners are bound on the tag, not in a spread).
- Starting something for the element's life (watchers, timers, listeners): `connected(vm, props, signal)` on a view, `connected(props, signal)` on a UI element (no `watch` there, BLD-2). Called once the ViewModel is there and the first render is drawn (LC-15), the signal aborts on a real teardown, not a move (LC-16), `props` is live (LC-17), never on the server (LC-18). Give the signal to `watch(…, { signal })`, `every`, `after`, `addEventListener(…, { signal })`; no field, no `#stop ??=` in `rendered()`.
- `ref` is for focus, measuring and third-party widgets. ViewModels never see refs (`templates.html#refs`). Work after every render goes in `rendered()` (RX-13, RX-14).
- Anything that reads state outside a template part (an `if (vm.loading)` early return) re-runs `render()` when it changes; reads inside `${}` update only that part (TPL-17, TPL-18).

## The same templates in JSX

A `.tsx` file may write a template as JSX instead of an `html` string: the same plugin compiles it to the same plan, so every rule above holds. Setup is two tsconfig options and nothing else (`tooling.html#jsx`); the fallback runtime is `@earkeep/framework/jsx-runtime` (`reference.html#api-jsx`). Nothing to import for markup; `repeat`, `choose`, `createRef` and the other helpers come from `@earkeep/framework` as before. The choice is per file, and each docs example has a switch on its top edge (`templates.html#syntax`).

```tsx
export class TodoItem extends ViewElement<TodoItemViewModel, { todo: Todo }> {
  render(vm: TodoItemViewModel) {
    return (
      <label class={{ done: vm.done }}>
        <input type="checkbox" prop:checked={vm.done} on:change={vm.toggle} /> {vm.title}
      </label>
    );
  }
}
```

The namespaces are the sigils, one to one, and a plain name is always an attribute, as in an `html` string (TPL-25):

| `html` | JSX |
|---|---|
| `attr=${v}`, `class=${[…]}`, `style=${{…}}` | `attr={v}`, `class={[…]}`, `style={{…}}`; a static value is `attr="v"` |
| `@click=${fn}` | `on:click={fn}`; a method is called on its object (TPL-21). `onClick` is a build error naming `on:click` |
| `@document:keydown=${fn}`, `@window:resize=${fn}` | `document:keydown={fn}`, `window:resize={fn}` (a JSX name takes one colon, so the target is the namespace) |
| `.prop=${v}` | `prop:prop={v}`. `value`, `checked` and a component's props are attributes unless written so: `prop:value={vm.draft}`, `prop:todo={t}` |
| `?disabled=${b}` | `bool:disabled={b}`; a bare `disabled` is the attribute |
| `<li ${spread(record)}>` | `<li {...record}>`, and `{...props.rest}` for rest props; same precedence (TPL-22 to TPL-24) |
| `ref=${r}` | `ref={r}` |
| `${cond ? html`…` : null}` | `{cond ? <b/> : null}` or `{cond && <b/>}` |
| ``repeat(items, key, (t) => html`<li/>`)`` | `{repeat(items, key, (t) => <li />)}`; `choose(...)` the same |
| `<slot name="x">`, `slot="x"` | the same |
| (several roots, `html` needs none) | `<>…</>` is the fragment |

- Draw a framework element by its tag, `<x-todo-item prop:todo={t} />`, or by its class, `<TodoItem prop:todo={t} />`, which is typed from its Props (a string, number or boolean prop also as a plain attribute, a required prop in either form); the plugin maps the class to its tag. A function is not a component: a type error (TPL-26).
- JSX text follows JSX whitespace rules (lines are trimmed), not html's: write `{" "}` for a space at a line break (TPL-5).
- A `.map()` over a list is matched by position as in html (TPL-15); use `repeat` for keyed rows.

## View-only behavior

- Show something while the ViewModel loads with `renderLoading()` and `renderError(error)`; the nearest ancestor that defines them is used (VW-10, VW-11). Details in `views.html#loading`.
- A view with a `Props`-taking ViewModel gets one ViewModel per element; inside `repeat` a row keeps it when moved (VW-7, VW-9).

## The ViewModel interface is minimal

- A ViewModel interface holds exactly what its view uses, and the build fails otherwise (VW-13, `views.html#minimal`): a member the view never touches is an error, remove it; a property the view only reads must be `readonly`; a property the view assigns (`vm.draft = …`) stays mutable; a method must be called or passed as a handler. Handing the whole ViewModel on where the build cannot follow it (a field read back as a value, `() => vm`, `{ vm }` into a function with no body, a spread, `vm[key]`) is an error too: pass the members the callee needs, or a narrower interface it declares. An object literal holding it (`walk({ vm, out })`) into a function with a body is followed.
- The view reaches the ViewModel through the first argument of `render` and `rendered`. Aliases, destructuring and helper functions that are handed `vm` are followed; handing the whole `vm` to a template binding, a field or a function with no body switches the check off for that view. Prefer passing what a helper needs (`vm.items`) over `vm`.
- Take a member out of the implementation too when nothing else uses it; keep it when the model or another view does.

## Slots and shadow DOM

Put `<slot>` and `<slot name="x">` in a light-DOM component; given children move into it, and fallback content shows when none are given (SL-1 to SL-4). `given(this, "actions")` returns what was given for a slot, to draw a wrapper only when needed. `static shadow = true` plus ``static styles = [css`…`]`` opts into a shadow root (SL-8). Read `composition.html` before using either.

## Common mistakes

- Writing a handler as an arrow function in the template (`@click=${() => this.save()}`, `@submit=${(e) => { … }}`): make it a method of the component or the ViewModel and pass its path (`@click=${this.save}`, `@change=${vm.toggle}`). It is called on its object with no binding (TPL-21). Name it with TS `private`, not `#`: `#private` members turn off in-place HMR (HMR-3). A view handler that needs the ViewModel reads `this.vm` (the framework holds it, VW-14), and the props `this.props`; no field, no assignment in `render`; one that needs an argument the event lacks is a method of the object that has it (`@remove=${tag.remove}`).
- Passing anything but a plain path as a handler and expecting it bound: only `a.b`, `a?.b`, `a[k]`, `this.#b`, `a.b!` and `a.b as T` are called on their object (the path is read as if with `?.`; `this` is that object, so a callback handed down as `on.x` or `props.x` should be an arrow function or a bound method; only event bindings are rewritten, so a method passed as a prop, `.onSave=${this.save}`, loses `this`). A conditional, a call or a variable is passed as it is (TPL-21).
- Passing a function as a prop (`.onToggle=${fn}`, a `Props` member typed `() => void`): props carry data (BLD-13). The child declares an event (`UIElement<P, { toggle: string }>`) and the parent binds `@toggle=${this.toggled}`.
- Giving a ViewModel an event (`open(e: CustomEvent<string>)`), or passing by path a method that declares a parameter (`@click=${vm.open}` with `open(id: string)`): the event would arrive as that argument (BLD-15). A view method reads the event and calls the ViewModel with values: `protected opened(e: CustomEvent<string>) { this.vm.open(e.detail); }`.
- Hand-wiring a field, `.value=${vm.draft} @input=${…}` with a cast: write `bind=${vm.draft}` (JSX `bind={vm.draft}`). A write with logic is a getter and setter pair on the ViewModel, never a method as the target. An element is bound through its `value` prop and a declared `input` event whose `detail` is the value (TPL-29); `ek-dialog` is not bindable.
- Setting an object through an attribute: use `.prop=`.
- Using `.value=${x}` and expecting it to overwrite what the user typed when `x` did not change: it will not, by design (TPL-3).
- Computing display strings in `render()` that several views need: put them in the ViewModel, where stories can show them.
- Putting a loading flag in the template with `await`: there is no async support; model it as a ViewModel field.
- Reaching into a child element right after render when it is lazily loaded: it may not be upgraded yet (SSR-15).
- Event casts (`e.target as HTMLInputElement`), `preventDefault` arrows, `querySelector`, re-emitting a child's event under the same name, markup helper functions: each has a better form in `antipatterns.html` (`currentTarget`, modifiers, refs, `emit`, components).
