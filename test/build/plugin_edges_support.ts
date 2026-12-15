/** The projects and helpers the plugin_edges tests share. */
import { build } from "vite";
import { viteConfig, writeProject, type Files } from "./helpers.ts";
import { type EarkeepOptions } from "../../src/vite/index.ts";

export const base: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import { container } from "@earkeep/framework";
import type { HelloAppViewModel as Impl } from "./HelloAppViewModel";
export interface HelloAppViewModel { readonly text: string }
@container<[typeof Impl], []>()
export class HelloApp extends ViewElement<HelloAppViewModel> {
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
  "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "hello"; }`,
};

export async function buildProject(files: Files, options: EarkeepOptions = {}) {
  const root = writeProject({ ...base, ...files });
  const result = await build({ ...viteConfig(root, options), mode: "production", build: { write: false, minify: false } });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
  return outputs.map((o) => ("code" in o ? o.code : "")).join("\n");
}
