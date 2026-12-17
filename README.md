# Earkeep framework

A small TypeScript frontend framework built on MVVM. Views are web components, ViewModels are interfaces, state is observable plain classes, and dependency injection is checked and wired at build time by a Vite plugin.

Website: **[framework.earkeep.com](https://framework.earkeep.com)**, with the documentation at [framework.earkeep.com/docs](https://framework.earkeep.com/docs/) (the same pages are in [`docs/`](./docs/index.html)).

## What it is

- **A view knows only an interface.** A view element depends on a ViewModel interface; the class behind it lives elsewhere and can be swapped for a mock.
- **Compile-time dependency injection.** The Vite plugin reads your types, checks what every view needs and writes the wiring.
- **Two kinds of component.** View elements render a ViewModel and their props; UI elements render only their props, like a native control.
- **Observable state, no base class.** Models and ViewModels are plain classes made observable at build time, and a view updates exactly the parts that read what changed.
- **A gallery and server rendering built in.** Stories are mocked ViewModels shown on one canvas, and `@earkeep/framework/ssr` renders pages in Node, Bun and Cloudflare Workers.

It was built for [Earkeep](https://earkeep.com), the ambient meeting transcriber, and every screen of its apps runs on it.

## Working on it

```sh
npm install
npm test              # the suite (Node, happy-dom and Chrome)
npm run test:runtimes # server rendering in Bun and workerd, hydrated in Chrome
npm run coverage      # held to 100% of statements, branches, functions and lines
npm run typecheck
npm run dev           # the test app, with its gallery at /__gallery
```

[`docs/spec.html`](./docs/spec.html) lists every rule by ID, and each rule has its test. Agent skills for writing code on the framework are in [`skills/`](./skills/), starting with `earkeep-framework`.

The website is the landing page in [`site/`](./site/) with the docs under `/docs/`: `npm run site:build` assembles it into `dist-site/`, and `npm run site:deploy` deploys it with Cloudflare's `cf` CLI, signed in to the account that holds it.

## Where development happens

This repository is split out of the Earkeep monorepo with `git subtree`, where the framework lives in `packages/framework/`. Issues and pull requests are welcome here; changes made here are pulled back into the monorepo.

## License

[MIT](./LICENSE)
