/** The projects and helpers the jsx tests share. */
import { build } from "vite";
import { viteConfig, writeProject, type Files } from "./helpers.ts";

export const index = `<!doctype html><html><body><x-main-panel></x-main-panel></body></html>`;
export const tsconfig = JSON.stringify({
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "bundler",
    strict: true,
    allowImportingTsExtensions: true,
    jsx: "react-jsx",
    jsxImportSource: "@earkeep/framework",
    paths: { "@earkeep/framework": [`${new URL("../../src/index.ts", import.meta.url).pathname}`] },
  },
});
export const options = {
  external: ["MainPanelViewModel"],
  include: "src/**/*.{ts,tsx}",
  stories: "src/**/*.stories.{ts,tsx}",
  tagPrefix: "x",
  mode: "production",
};

/** A view `Main` whose render returns `body`, with a `Chip` element beside it. */
export function project(body: string, extra: Files = {}, vm = "") {
  return writeProject({
    "index.html": index,
    "tsconfig.json": tsconfig,
    "src/chip.tsx": `
import { UIElement } from "@earkeep/framework";
export class Chip extends UIElement<{ label: string; someProp?: string; isOpen?: boolean }> {
  render({ label }: { label: string }) { return <i>{label}</i>; }
}`,
    "src/main.tsx": `
import { container, ViewElement, repeat } from "@earkeep/framework";
import * as ui from "./chip.tsx";
import { Chip } from "./chip.tsx";
void [ui, Chip, repeat];
export interface MainPanelViewModel { ${vm} }
@container<[], [MainPanelViewModel]>()
export class MainPanel extends ViewElement<MainPanelViewModel> {
  render(vm: MainPanelViewModel) { return ${body}; }
}`,
    ...extra,
  });
}

export async function code(root: string, files = {}) {
  const result = await build({
    ...viteConfig(root, { include: options.include, stories: options.stories, external: options.external }),
    build: { write: false, minify: false },
    ...files,
  });
  const outputs = (Array.isArray(result) ? result : [result as never]).flatMap((r: { output: unknown[] }) => r.output);
  return outputs.map((o) => (o as { code?: string }).code ?? "").join("\n");
}
