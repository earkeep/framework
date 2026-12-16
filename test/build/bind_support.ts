/** The projects and helpers the bind tests share. */
import { expect } from "vitest";
import { build } from "vite";
import earkeep from "../../src/vite/index.ts";
import { viteConfig, writeProject } from "./helpers.ts";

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

export interface Setup {
  /** What the view returns. */
  body: string;
  /** Members of the ViewModel interface. */
  vm?: string;
  /** Code between the interface and the view. */
  preamble?: string;
  /** Props and events of the `Field` element. */
  field?: { props: string; events: string };
  jsx?: boolean;
}

export function project({
  body,
  vm = "",
  preamble = "",
  field = { props: "{ value: string; type?: string }", events: "{ input: string }" },
  jsx = false,
}: Setup) {
  const ext = jsx ? "tsx" : "ts";
  return writeProject({
    "index.html": `<!doctype html><html><body><x-main-panel></x-main-panel></body></html>`,
    "tsconfig.json": tsconfig,
    [`src/field.${ext}`]: `
import { UIElement, html } from "@earkeep/framework";
export type FieldProps = ${field.props};
export const imported = "";
export class Field extends UIElement<FieldProps, ${field.events}> {
  render() { return ${jsx ? "<b></b>" : "html`<b></b>`"}; }
}`,
    [`src/plain.${ext}`]: `
import { UIElement, html } from "@earkeep/framework";
export class Plain extends UIElement<{ value?: string }> {
  render() { return ${jsx ? "<b></b>" : "html`<b></b>`"}; }
}
export class Silent extends UIElement<{ label?: string }, { toggle: string }> {
  render() { return ${jsx ? "<b></b>" : "html`<b></b>`"}; }
}`,
    [`src/main.${ext}`]: `
import { container, ViewElement, html } from "@earkeep/framework";
import { Field, imported } from "./field.${ext}";
import { Plain, Silent } from "./plain.${ext}";
void [Field, Plain, Silent, imported];
export interface MainPanelViewModel { ${vm} }
${preamble}
@container<[], [MainPanelViewModel]>()
export class MainPanel extends ViewElement<MainPanelViewModel> {
  render(vm: MainPanelViewModel) { return ${body}; }
}`,
  });
}

export interface Output {
  type: string;
  code?: string;
}

/** The code of the build. */
export async function built(root: string, plugins?: unknown[]): Promise<string> {
  const options = { external: ["MainPanelViewModel"], include: "src/**/*.{ts,tsx}", serverRender: false };
  const result = await build({
    ...viteConfig(root, options, plugins ? { plugins: [...(plugins as never[]), earkeep(options)] } : {}),
    mode: "production",
    build: { write: false, minify: false },
  });
  const outputs = (Array.isArray(result) ? result.flatMap((r) => r.output) : "output" in result ? result.output : []) as Output[];
  return outputs
    .filter((o) => o.type === "chunk")
    .map((o) => o.code)
    .join("\n");
}

/** The compiled template of the view: its markup, its parts and the thunk flags, as one string. */
export const template = (code: string) => code.slice(code.indexOf("var __ekT0 = compiled(")).split(");")[0];

/** The values the view hands the template, in order. */
export const values = (code: string) => code.slice(code.indexOf("htmlCompiled(__ekT0, [")).split("]);")[0].replace(/\s+/g, " ");

export const failing = async (setup: Setup, ...patterns: RegExp[]) => {
  const error = await built(project(setup)).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, "the build should have been refused").toBeInstanceOf(Error);
  for (const pattern of patterns) expect((error as Error).message).toMatch(pattern);
};
