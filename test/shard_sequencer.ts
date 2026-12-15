/**
 * Splits the suite across CI jobs (`vitest --shard=i/N`, tests.yml) by what each file costs, not by a hash of its path:
 * Vitest's own split gives every shard the same number of files, and a dozen build tests that run Vite builds take
 * minutes each beside the milliseconds of the rest, so a hash can put four of them in one shard.
 *
 * Every shard receives the same full list of specifications and takes its share of one deterministic assignment (the
 * heaviest file first, each to the lightest shard so far), so each file lands in exactly one shard and none is left
 * out. A file without an entry in `SECONDS` costs `DEFAULT_SECONDS`. The numbers are only a guide to the balance, taken
 * from a CI run (2 vCPU); a wrong one makes a shard slower, never a test missing.
 */
import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

const DEFAULT_SECONDS = 2;
/** Build tests run Vite builds, about ten times slower on a CI runner than on a laptop. */
const DEFAULT_BUILD_SECONDS = 6;

const SECONDS: Record<string, number> = {
  "test/build/bind.test.ts": 45,
  "test/build/view_model_use.test.ts": 110,
  "test/build/handler_checks.test.ts": 100,
  "test/build/overlays.test.ts": 70,
  "test/build/jsx.test.ts": 50,
  "test/build/declared_events.test.ts": 46,
  "test/build/build.test.ts": 40,
  "test/build/analyze_edges.test.ts": 36,
  "test/build/plugin_edges.test.ts": 35,
  "test/build/jsx_opt_in.test.ts": 21,
  "test/build/rule_tests_build.test.ts": 19,
  "test/build/app_scopes.test.ts": 18,
  "test/build/cli.test.ts": 17,
  "test/build/declared_events_jsx.test.ts": 14,
  "test/build/chrome.test.ts": 13,
  "test/build/graph.test.ts": 13,
};

/** The shard (1-based) each specification goes to, keyed by project and path. */
export function assignShards(specs: { key: string; seconds: number }[], count: number): Map<string, number> {
  const load = new Array<number>(count).fill(0);
  const assignment = new Map<string, number>();
  const heaviestFirst = [...specs].sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : 1));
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
        seconds: SECONDS[relative(root, spec.moduleId)] ?? (spec.project.name === "build" ? DEFAULT_BUILD_SECONDS : DEFAULT_SECONDS),
      })),
      count,
    );
    return files.filter((spec) => assignment.get(keyOf(spec)) === index);
  }
}
