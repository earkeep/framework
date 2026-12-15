/** The projects and helpers the handler_checks tests share. */
import { build } from "vite";
import type { Checks } from "../../src/vite/types.ts";
import { viteConfig, writeProject } from "./helpers.ts";

export const tsconfig = (extra = {}) =>
  JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "bundler",
      strict: true,
      allowImportingTsExtensions: true,
      jsx: "react-jsx",
      jsxImportSource: "@earkeep/framework",
      paths: { "@earkeep/framework": [`${new URL("../../src/index.ts", import.meta.url).pathname}`] },
      ...extra,
    },
  });

export interface Setup {
  /** The template or JSX the view returns. */
  body: string;
  /** Members of the ViewModel interface the view uses (each is called by the body). */
  vm?: string;
  /** Code between the interface and the view. */
  preamble?: string;
  /** The view's members besides render. */
  members?: string;
  /** Props of the `Card` element. */
  cardProps?: string;
  jsx?: boolean;
}

export function project({ body, vm = "", preamble = "", members = "", cardProps = "{ label?: string }", jsx = false }: Setup) {
  const ext = jsx ? "tsx" : "ts";
  return writeProject({
    "index.html": `<!doctype html><html><body><x-main-panel></x-main-panel></body></html>`,
    "tsconfig.json": tsconfig(),
    [`src/card.${ext}`]: `
import { UIElement, html } from "@earkeep/framework";
export type CardProps = ${cardProps};
export class Card extends UIElement<CardProps, { toggle: string }> {
  render() { return ${jsx ? "<b></b>" : "html`<b></b>`"}; }
}`,
    [`src/main.${ext}`]: `
import { container, ViewElement, html } from "@earkeep/framework";
import { Card } from "./card.${ext}";
void [Card];
export interface MainPanelViewModel { ${vm} }
declare function plain(value: string): void;
${preamble}
@container<[], [MainPanelViewModel]>()
export class MainPanel extends ViewElement<MainPanelViewModel> {
  ${members}
  render(vm: MainPanelViewModel) { return ${body}; }
}`,
  });
}

/**
 * Builds a project and returns the warnings the build reported. Rolldown's own slow-build notice (code PLUGIN_TIMINGS; its option
 * was renamed bundlerTimings) is switched off: it appears only when a machine is loaded, so a test that expects an empty
 * list would fail there. Every other warning, the framework's included, is kept.
 */
export async function built(root: string, checks?: Partial<Checks>) {
  const warnings: string[] = [];
  await build({
    ...viteConfig(root, { external: ["MainPanelViewModel"], include: "src/**/*.{ts,tsx}", checks }),
    mode: "production",
    build: {
      write: false,
      minify: false,
      rollupOptions: {
        checks: { bundlerTimings: false, pluginTimings: false },
        onwarn: (w) => warnings.push(w.message),
      },
    },
  });
  return warnings;
}
