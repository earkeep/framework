/** The projects and helpers the overlays tests share. */
import { build } from "vite";
import { viteConfig, writeProject, type Files } from "./helpers.ts";
import type { EarkeepOptions } from "../../src/vite/index.ts";

export const base: Files = {
  "index.html": `<!doctype html><html><body><x-app></x-app></body></html>`,
  "src/types.ts": `
export interface Backend { readonly name: string }
export interface AppViewModel { readonly text: string }
export interface RowViewModel { readonly text: string }
export interface Clock { now(): number }`,
  "src/models.ts": `
import type { Backend, AppViewModel, RowViewModel } from "./types";
export class AppViewModelImpl implements AppViewModel {
  constructor(private readonly backend: Backend) {}
  get text() { return this.backend.name; }
}
export class RowViewModelImpl implements RowViewModel { text = "row"; }`,
  "src/app.services.ts": `
import type { Clock } from "./types";
export { AppViewModelImpl } from "./models";
export const clock = (): Clock => ({ now: () => 1 });`,
  "src/app_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel, Backend } from "./types";
import type { RowViewModelImpl } from "./models";
import "./item_row_view";
@container<[typeof import("./app.services.ts"), typeof RowViewModelImpl], [Backend]>()
export class AppView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<p>\${vm.text}</p><x-item-row></x-item-row>\`; }
}`,
  "src/item_row_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
};

export const options: EarkeepOptions = { boundaries: ["Backend"] };

export async function buildProject(files: Files, opts: EarkeepOptions = options) {
  const root = writeProject({ ...base, ...files });
  const result = await build({ ...viteConfig(root, opts), mode: "production", build: { write: false, minify: false } });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
  const html = outputs.find((o) => o.fileName === "index.html");
  return {
    root,
    code: outputs.map((o) => ("code" in o ? o.code : "")).join("\n"),
    html: html && "source" in html ? String(html.source) : "",
    files: outputs.map((o) => o.fileName),
  };
}

export const fails = (files: Files, opts: EarkeepOptions = options) =>
  buildProject(files, opts).then(
    () => "",
    (e: Error) => e.message,
  );

/** AppView with `decl` as its declaration and `extra` declared beside it. */
export const appView = (decl: string, extra = "") => `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel, Backend } from "./types";
import type { RowViewModelImpl } from "./models";
import "./item_row_view";
${extra}
${decl}
export class AppView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<p>\${vm.text}</p><x-item-row></x-item-row>\`; }
}`;
