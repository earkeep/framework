# Earkeep framework

A small TypeScript frontend framework built on MVVM. Views are web components, ViewModels are interfaces, state is observable plain classes, and dependency injection is checked and wired at build time by a Vite plugin.

Website and documentation: **[framework.earkeep.com](https://framework.earkeep.com)**

## What it is

- **A view knows only an interface.** A view element depends on a ViewModel interface; the class behind it lives elsewhere and can be swapped for a mock.
- **Compile-time dependency injection.** The Vite plugin reads your types, checks what every view needs and writes the wiring.
- **Two kinds of component.** View elements render a ViewModel and their props; UI elements render only their props, like a native control.
- **Observable state, no base class.** Models and ViewModels are plain classes made observable at build time, and a view updates exactly the parts that read what changed.
- **A gallery and server rendering built in.** Stories are mocked ViewModels shown on one canvas, and `@earkeep/framework/ssr` renders pages in Node, Bun and Cloudflare Workers.

A ViewModel interface sits beside the view that draws it, and the `@container` line says what the view provides and what it takes from above:

```ts
import { ViewElement, container, html } from "@earkeep/framework";
import type { TodoItemViewModel } from "./todo_item";

export interface TodoListViewModel {
  readonly remaining: number;
  readonly loading: boolean;
  draft: string; // writable: the view binds the input to it
  add(): void;
}

@container<[], [TodoListViewModel, TodoItemViewModel]>()
export class TodoList extends ViewElement<TodoListViewModel> {
  render(vm: TodoListViewModel) {
    if (vm.loading) return html`<p>Loading…</p>`;
    return html`
      <form @submit=${this.add}>
        <input bind=${vm.draft} />
        <button ?disabled=${!vm.draft}>Add</button>
      </form>
      <p>${vm.remaining} left</p>
    `;
  }
  private add(e: Event) {
    e.preventDefault();
    this.vm.add();
  }
}
```

### Performance

On [js-framework-benchmark](https://github.com/krausest/js-framework-benchmark)'s keyed table app, Earkeep is within 4% of Solid and within 9% of hand-written DOM code (geometric mean of the duration benchmarks). The method, the table and what makes it fast are in the [performance section](https://framework.earkeep.com/docs/tooling#performance).

It was built for [Earkeep](https://earkeep.com), the ambient meeting transcriber, and every screen of its apps runs on it.

## Getting started

Install it next to Vite 8 (Node 22.12 or newer):

```sh
npm install @earkeep/framework
```

Add the plugin to `vite.config.ts`. It scans `src/` on its own, and nothing is registered by hand:

```ts
import { defineConfig } from "vite";
import earkeep from "@earkeep/framework/vite";

export default defineConfig({
  plugins: [earkeep()],
});
```

Write a UI element, a component that renders only its props:

```ts
// src/tag_chip.ts
import { UIElement, html } from "@earkeep/framework";

export interface TagChipProps {
  label: string;
}

export class TagChip extends UIElement<TagChipProps> {
  render({ label }: TagChipProps) {
    return html`<span class="tag">${label}</span>`;
  }
}
```

The class is named `TagChip`, so its tag is `<x-tag-chip>`. Use it in the page by that tag:

```html
<body>
  <x-tag-chip label="urgent"></x-tag-chip>
  <script type="module" src="/src/main.ts"></script>
</body>
```

Run `npx vite` and the chip renders. The package also installs the `earkeep` command (gallery screenshots, `earkeep needs`, the agent skill) and `earkeep-ssr` (a server-rendering proxy and prerenderer).

## Documentation

The pages are at [framework.earkeep.com](https://framework.earkeep.com), and they also ship in the package's `docs/` folder.

- [Your first element](https://framework.earkeep.com/docs/first_element): the plugin, UI elements, props and events.
- [Templates](https://framework.earkeep.com/docs/templates): bindings, conditionals, lists and JSX.
- [Views and ViewModels](https://framework.earkeep.com/docs/views): view elements, ViewModel interfaces and their classes.
- [Reactivity](https://framework.earkeep.com/docs/reactivity): observable state, computed values and effects.
- [Services](https://framework.earkeep.com/docs/services): `@container`, services files and dependency injection.
- [Testing](https://framework.earkeep.com/docs/testing): ViewModels as plain classes, mounted views and fakes.
- [Server-side rendering](https://framework.earkeep.com/docs/ssr): the renderer, handing state to the browser, hydration.
- [Reference](https://framework.earkeep.com/docs/reference): the API and the plugin's options.
- [The spec](https://framework.earkeep.com/docs/spec): every rule by ID, each with its test.

Agent skills for writing code on the framework are in [`skills/`](https://github.com/earkeep/framework/tree/main/skills), starting with `earkeep-framework`.

## Working on it

```sh
npm install
npm test              # the suite (Node, happy-dom and Chrome)
npm run coverage      # held to 100% of statements, branches, functions and lines
npm run typecheck
npm run dev           # the test app, with its gallery at /__gallery
```

The website (the landing page in `site/` with the docs under `/docs/`) builds with `npm run site:build` and deploys with `npm run site:deploy`.

### Contributing

[Issues](https://github.com/earkeep/framework/issues) are welcome on GitHub.

## License

[MIT](https://github.com/earkeep/framework/blob/main/LICENSE)
