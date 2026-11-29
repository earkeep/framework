# Rendering benchmark

The duration benchmarks of [js-framework-benchmark](https://github.com/krausest/js-framework-benchmark), run locally against Earkeep and other frameworks on the same machine and Chrome.

| Framework | Version | Written like |
| --- | --- | --- |
| vanilla | n/a | hand-written DOM code, the baseline |
| Solid | 1.9 | the official keyed entry (signals per label, `createSelector`) |
| Svelte | 5 | the official keyed entry (`$state.raw` rows, `$state` labels) |
| Vue | 3.5 | the official keyed entry (`shallowRef`, `v-memo`) |
| Lit | 3.3 | `lit-html` with the `repeat` directive |
| React | 19 | the official hooks entry (`useReducer`, `memo` rows) |
| Earkeep | this repo | a view element, a ViewModel class and a `Row` model class, as the docs teach |

Every app renders the same keyed table with the same data generator (`shared/data.js`) and stylesheet (`shared/bench.css`). None of them is rendered on the server, so Earkeep is built with `serverRender: false`, which leaves hydration out as the others do.

## Running

```sh
npm install            # in bench/
node build.mjs         # production builds of every app into dist/
node run.mjs           # all benchmarks, 10 samples each
node run.mjs --runs 5 --fw vanilla,earkeep --bench 03,05
sh parity.sh           # three rounds of vanilla, Solid and Earkeep, each on a quiet machine
node profile.mjs earkeep 05 8   # CPU profile of one benchmark step
MINIFY=0 node build.mjs earkeep # readable function names for profiling
```

`run.mjs` prints the median duration per benchmark and framework, each framework's slowdown against the fastest, and their geometric mean, and saves the samples in `results/`.

## How it measures

The same operations, warmups and CPU throttling as `webdriver-ts/src/benchmarksCommon.ts` in js-framework-benchmark:

| Benchmark | Warmups | CPU throttling |
| --- | --- | --- |
| create rows: 1,000 rows | 5 | 1x |
| replace all rows: all 1,000 rows | 5 | 1x |
| partial update: every 10th of 1,000 rows | 3 | 4x |
| select row: highlight one row (10 more samples, as officially) | 5 | 4x |
| swap rows: rows 2 and 999 of 1,000 | 5 | 4x |
| remove row: one of 1,000 | 5 | 2x |
| create many rows: 10,000 rows | 5 | 1x |
| append rows to large table: 1,000 to 1,000 | 5 | 1x |
| clear rows: 1,000 | 5 | 4x |

Each sample is a fresh page: load, warm up, force a garbage collection, wait 50 ms for the warmups' last frame, set the throttling, then trace one click. The duration runs from the click event to the end of the last rendering step it caused (style, layout, paint) in the Chrome trace. Chrome runs headless with vsync and the frame rate limit off, so durations are script plus rendering without waiting for a frame. Within each round every framework is measured once, so changes in machine load affect them alike.

The numbers are comparable with each other, not with the official results table: a different machine, Chrome version and stylesheet.
