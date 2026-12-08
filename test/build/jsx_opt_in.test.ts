/**
 * A project opts in to JSX by what the docs say and nothing else: the two tsconfig options, the plugin with its default
 * `include`, and the package resolved the way an install resolves it (no aliases, no paths).
 */
import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import ts from "typescript";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import earkeep from "../../src/vite/index.ts";
import { cleanup, nodeModules, writeProject } from "./helpers.ts";

afterAll(cleanup);

/** Two whole-project type checks from scratch, or a Vite build: seconds alone, a minute on a machine at load 30. */
const HEAVY = 120_000;

/** The compiler options a project has anyway, then the two the docs add (docs/tooling.html#jsx). */
const tsconfig = JSON.stringify({
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "bundler",
    lib: ["ES2023", "DOM", "DOM.Iterable"],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    jsx: "react-jsx",
    jsxImportSource: "@earkeep/framework",
  },
  include: ["src"],
});

const files = {
  "tsconfig.json": tsconfig,
  "index.html": `<!doctype html><html><body><x-hello></x-hello></body></html>`,
  "src/chip.tsx": `
import { UIElement } from "@earkeep/framework";
export class Chip extends UIElement<{ label: string; tags?: string[] }> {
  render({ label }: { label: string }) { return <i>{label}</i>; }
}`,
  "src/hello_view.tsx": `
import { ViewElement, container, createRef, repeat } from "@earkeep/framework";
import { Chip } from "./chip.tsx";

export interface HelloViewViewModel { readonly names: string[]; draft: string; add(): void }

@container<[], [HelloViewViewModel]>()
export class HelloView extends ViewElement<HelloViewViewModel> {
  #input = createRef<HTMLInputElement>();
  render(vm: HelloViewViewModel) {
    return (
      <form on:submit={(e) => { e.preventDefault(); vm.add(); }}>
        <input ref={this.#input} prop:value={vm.draft} on:input={(e) => (vm.draft = e.currentTarget.value)} />
        <button bool:disabled={!vm.draft}>Add</button>
        {repeat(vm.names, (n) => n, (n) => <Chip label={n} prop:tags={[n]} />)}
      </form>
    );
  }
}`,
};

function project(extra: Record<string, string> = {}) {
  const root = writeProject({ ...files, ...extra });
  // What an install gives a project: the packages in its node_modules.
  symlinkSync(nodeModules, join(root, "node_modules"), "dir");
  return root;
}

function diagnostics(root: string) {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(root, "tsconfig.json"),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => {
        throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n"));
      },
    },
  )!;
  const program = ts.createProgram(config.fileNames, config.options);
  return ts
    .getPreEmitDiagnostics(program)
    .filter((d) => d.file && !d.file.fileName.includes("/node_modules/"))
    .map(
      (d) =>
        `${d.file!.fileName.split("/").pop()}:${d.file!.getLineAndCharacterOfPosition(d.start!).line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`,
    );
}

describe("opting in to JSX from the docs alone", () => {
  it(
    "builds a .tsx app with the plugin's default include, the markup lowered at build time",
    async () => {
      const root = project();
      const result = await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [earkeep({ external: ["HelloViewViewModel"] })],
        build: { write: false, minify: false },
      });
      const out = (Array.isArray(result) ? result : [result as never])
        .flatMap((r: { output: unknown[] }) => r.output)
        .map((o) => (o as { code?: string }).code ?? "")
        .join("\n");
      expect(out).toContain("x-chip");
      expect(out).toContain("@submit");
      expect(out).toContain(".value");
      expect(out).toContain("?disabled");
      expect(out).toContain(".tags");
      expect(out).not.toContain("jsx-runtime");
    },
    HEAVY,
  );

  it(
    "type-checks with the two tsconfig options, and refuses the old names and function components",
    () => {
      expect(diagnostics(project())).toEqual([]);
      const bad = diagnostics(
        project({
          "src/bad.tsx": `
const Fn = () => <p />;
export const a = <Fn />;
export const b = <button onClick={() => 1} />;
export const c = <input on:input={(e: KeyboardEvent) => e.key} />;
`,
        }),
      );
      // The function component, the old event name and the wrong event are one error each, on their own lines.
      expect(bad.map((m) => m.split(": ")[0])).toEqual(["bad.tsx:3", "bad.tsx:4", "bad.tsx:5"]);
    },
    HEAVY,
  );
});
