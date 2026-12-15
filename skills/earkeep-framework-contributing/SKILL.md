---
name: earkeep-framework-contributing
description: Use when changing the source, docs or skills of @earkeep/framework itself (src/, test/, docs/, skills/), as opposed to using it in an app. Covers the coverage gate, where tests go, rule IDs, regenerating the spec index, and keeping the skills in sync.
---

# Changing the framework itself

Entry point: `earkeep-framework`. This package must stay self-contained, so nothing in `src/`, `docs/` or `skills/` may point outside it or name an app that uses it.

## The gate

- `npm run typecheck`, then `npm run coverage` (the package's scripts). The suite must cover **100% of statements, branches, functions and lines** in `src/` (`vitest.config.ts`). A change arrives with the test that runs every line it adds; do not add `/* c8 ignore */`, delete the unreachable branch.
- One suite run at a time on the machine: each run (the coverage run and the runtimes run alike) waits for a slot in `/tmp/earkeep-test-slots-<uid>` (`test/run_slot.ts`, tested in `test/build/run_slot.test.ts`), because parallel runs launching Chrome fail each other on timing. The folder is fixed, not derived from TMPDIR or HOME, so a shell, ssh, cron, a hook and an agent sandbox all meet in it. A slot is a file naming its holder (pid, process start time, folder, command, start); it is live while that pid runs with that start time, whatever its age (a sleeping laptop stops the holder's clock), and a dead holder's slot is taken over under a mkdir mutex. Waiting is first come, first served (ticket files). A queued run prints who holds the slot and for how long, every 5 minutes, and louder after 30 naming the pid to kill: read that before assuming a hang. It never runs without a slot. Watch mode claims none. `EARKEEP_TEST_SLOTS=2` allows more at once.
- One headless Chrome for the machine: the browser project, the build tests, `earkeep screenshot` and the server renderer's hydration tests (`test/ssr/runtimes/`) connect to a shared Playwright browser server (`src/server/chrome.ts`, `bin/chrome_server.js`, port 9341; the repository's browser projects use Chromium on 9342) instead of launching their own. The first caller starts it (output in `/tmp/earkeep-chrome-<uid>/<port>.log`, whose tail is in the error of a failed start). Every process that called `ensureChrome()` beats a heartbeat for as long as it lives (Vitest's provider connects without beating), and the server exits after 15 minutes without one, or at once when its browser dies. Its websocket path carries a random token, kept (stable across server restarts, so a long-lived session can reconnect) with the server's pid and playwright-core version in 0600 files in that 0700 folder; a port held by something else, or by a server of another playwright-core version, is an error naming the port. Never `chromium.launch()` in a test: call `chrome()` and `close()` it, which disconnects. Tests of the server itself use ports 9500-9599 and never stop the servers on 9341/9342.
- Tests live in `test/app/tests/` (the black-box suite over the todo app in `test/app/src`, run in happy-dom and again in Chrome) and `test/build/` (what `vite build` reports, run in node). Run one file with `npx vitest run <file>` from the package; use `--project build` for `test/build`.
- Write the test first and watch it fail against the broken code. Anything that needs real browser behavior is a `*.browser.test.ts`.
- Every example in the docs is exercised by a test (`test/app/tests/testing.test.ts` holds the "examples from the docs"). When you change an example, change the test with it.

## Rules and docs move with the code

- Pages are in `docs/*.html`. A behavior the framework guarantees is a `<p class="rule" id="XX-n">` or `<li class="rule" id="XX-n">` containing `<a class="id" href="#XX-n">XX-n</a>` then the text. IDs are stable: a changed behavior keeps its ID, a removed one leaves it unused, and a new one takes the next free number of its family.
- Every rule needs a test that cites it: put its ID in the title of a `describe`, `it` or `test` under `test/` (`it("RX-7: …")`; in `test/types/types.ts` a `// rule: ID` comment). Prefer a black-box test (the app suite, a build, a browser) over a unit test. IDs in comments or other strings do not count. A rule no test can show (DOC-1, an import-order instruction) is exempt with its reason in `docs/rule_tests_exempt.json`. `node docs/rule_tests_check.ts` lists rules without a test, cited IDs that are no rule, and stale exemptions; it runs in `test/build/docs.test.ts`.
- Families are listed in `docs/spec_index.ts` (`families`). A new family needs an entry there.
- After editing rules run `node docs/spec_index.ts`, which rewrites `docs/spec.html`. The suite fails when it is stale (`test/build/docs.test.ts` runs `node docs/spec_index.ts --check`).
- Public API changes also change `docs/reference.html` (`#api-*` blocks), the chapter that teaches it, and the plugin options table in `docs/tooling.html#options`.
- Build errors are listed in `docs/tooling.html#checks` with their rule.

## The skills

`skills/` teaches agents how to use the framework, so a stale skill misleads worse than none.

- Each skill is one job. A new capability goes into the skill whose job it is, or a new `earkeep-framework-<job>` folder if no skill fits; add it to the table in `earkeep-framework/SKILL.md`.
- Link to docs rather than copy them: cite `page.html#id` and rule IDs. `docs/skills_check.ts` verifies that every cited anchor and rule ID exists, that each `SKILL.md` has `name` equal to its folder and a `description`, and that every skill folder is in the umbrella's table. Run it with `node docs/skills_check.ts`; it also runs in the build test project.
- Keep a skill between roughly 40 and 200 lines. Move depth to the docs.
- When you rename an anchor or retire a rule ID, search the skills for it (the check will).
- Check a code example against `test/app/src` or `src/` before writing it. Type-check a new one by dropping it in a scratch file under `test/app/src` and running `npm run typecheck`, then delete the file.
- Describe the framework, not an app's conventions: file naming and class naming beyond what the docs state belong to the project that uses it.

## Where things are

`src/element.ts` (components), `template.ts` and `spread.ts` (templates), `reactivity.ts` and `scheduler.ts` (with `queue.ts`, the per-document queue, and `errors.ts`, where errors are reported), `meta.ts` (a component's meta), `di.ts`, `container.ts`, `overlay.ts`, `provide.ts` (injection), `slots.ts`, `vite/` (the plugin: class analysis, the DI plan, overlays, services files, annotations) with `plan.ts` and `scan.ts` beside the runtime, `fakes.ts` and `testing.ts`, `gallery*.ts` and `stories.ts`, `server_render.ts` (the client half of server rendering: state handover, the pending-task event) with `server_protocol.ts` (what the client half and `src/ssr/` agree on), `cli.ts` and `server/` (the command line: `needs`, `screenshot`, `skill`). `docs/index.html#files` explains what the plugin writes for each file you author.

`src/ssr/` is the server renderer (the server DOM in `dom/`, `install.ts`, `render.ts`, `handler.ts`, `node.ts`, `vite.ts`, `cli.ts`), exported as `@earkeep/framework/ssr` and its subpaths. Its tests are `test/ssr/`: the `ssr-unit` and `ssr-app` projects run in the coverage gate, and `ssr-runtimes` (Bun, workerd, Chrome hydration) is opt in with `npm run test:runtimes` and runs in pre-commit.
