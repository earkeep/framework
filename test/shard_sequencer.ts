/**
 * Splits the suite across CI jobs (`vitest --shard=i/N`, tests.yml) by what each file costs, not by a hash of its path:
 * Vitest's own split gives every shard the same number of files, and a dozen build tests that run Vite builds take
 * minutes each beside the milliseconds of the rest, so a hash can put four of them in one shard.
 *
 * Every shard receives the same full list of specifications and takes its share of one deterministic assignment (the
 * heaviest file first, each to the lightest shard so far), so each file lands in exactly one shard and none is left
 * out. A file without an entry in `SECONDS` costs `DEFAULT_SECONDS`. The numbers are only a guide to the balance, taken
 * from a CI run (2 vCPU) and a local one scaled to it (a build test takes about 13 times as long there); a wrong one makes a shard slower, never a test missing.
 */
import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

const DEFAULT_SECONDS = 2;
/** Build tests run Vite builds, about 13 times slower on a CI runner than on a laptop. */
const DEFAULT_BUILD_SECONDS = 4;

const SECONDS: Record<string, number> = {
  "test/build/bind.test.ts": 22,
  "test/build/bind_2.test.ts": 22,
  "test/build/bind_3.test.ts": 22,
  "test/build/handler_checks.test.ts": 54,
  "test/build/view_model_use.test.ts": 32,
  "test/build/rule_tests_build.test.ts": 31,
  "test/build/overlays_2.test.ts": 30,
  "test/build/jsx_opt_in.test.ts": 30,
  "test/build/chrome.test.ts": 30,
  "test/build/build.test.ts": 30,
  "test/build/view_model_use_4.test.ts": 26,
  "test/build/jsx_2.test.ts": 26,
  "test/build/declared_events.test.ts": 25,
  "test/build/jsx.test.ts": 23,
  "test/build/declared_events_2.test.ts": 23,
  "test/build/graph_page.test.ts": 22,
  "test/build/overlays_3.test.ts": 21,
  "test/build/app_scopes.test.ts": 21,
  "test/build/handler_checks_3.test.ts": 20,
  "test/build/handler_checks_4.test.ts": 12,
  "test/build/overlays.test.ts": 19,
  "test/build/handler_checks_2.test.ts": 19,
  "test/build/view_model_use_3.test.ts": 18,
  "test/build/view_model_use_2.test.ts": 17,
  "test/build/plugin_edges_2.test.ts": 17,
  "test/build/plugin_edges.test.ts": 17,
  "test/build/analyze_edges_2.test.ts": 17,
  "test/build/run_slot.test.ts": 16,
  "test/build/dev_sources.test.ts": 14,
  "test/build/graph.test.ts": 12,
  "test/build/declared_events_jsx.test.ts": 12,
  "test/build/gallery.test.ts": 9,
  "test/build/analyze_edges.test.ts": 9,
  "test/build/lazy.test.ts": 8,
  "test/build/cli.test.ts": 8,
  "test/build/ssr_boundary.test.ts": 7,
  "test/build/build_2.test.ts": 6,
};

/**
 * Files that need Playwright's own Chromium on the machine. The shard that runs one installs it with its system
 * libraries and the others skip that (the framework-tests job in tests.yml, `matrix.shard == 1`), so these are pinned
 * to that shard. One that moves without the pin fails its job, loudly.
 */
const PINNED: Record<string, number> = { "test/build/chrome.test.ts": 1 };

/** What installing Playwright's Chromium and its system libraries costs the shard that does. */
const INSTALL_SECONDS = 40;

/** The shard (1-based) each specification goes to, keyed by project and path. */
export function assignShards(specs: { key: string; path: string; seconds: number }[], count: number): Map<string, number> {
  const load = new Array<number>(count).fill(0);
  const assignment = new Map<string, number>();
  const installed = new Set<number>();
  const free = [];
  for (const spec of specs) {
    const pin = PINNED[spec.path];
    if (pin === undefined) {
      free.push(spec);
    } else {
      load[pin - 1] += spec.seconds + (installed.has(pin) ? 0 : INSTALL_SECONDS);
      installed.add(pin);
      assignment.set(spec.key, pin);
    }
  }
  const heaviestFirst = free.sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : 1));
  for (const spec of heaviestFirst) {
    let lightest = 0;
    for (let i = 1; i < count; i++) if (load[i] < load[lightest]) lightest = i;
    load[lightest] += spec.seconds;
    assignment.set(spec.key, lightest + 1);
  }
  return assignment;
}

export default class ShardSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const root = this.ctx.config.root;
    const keyOf = (spec: TestSpecification) => `${spec.project.name}:${relative(root, spec.moduleId)}`;
    const assignment = assignShards(
      files.map((spec) => ({
        key: keyOf(spec),
        path: relative(root, spec.moduleId),
        seconds: SECONDS[relative(root, spec.moduleId)] ?? (spec.project.name === "build" ? DEFAULT_BUILD_SECONDS : DEFAULT_SECONDS),
      })),
      count,
    );
    return files.filter((spec) => assignment.get(keyOf(spec)) === index);
  }
}
