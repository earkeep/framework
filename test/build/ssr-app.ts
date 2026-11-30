/** A small app for the server rendering tests: items from an API that needs a cookie, a shadow DOM pill. */
import type { Plugin } from "vite";

export const files = {
  "index.html": `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Items</title></head><body><x-items-app></x-items-app></body></html>`,
  "src/ItemsApp.ts": `
import { ViewElement, html, repeat } from "@earkeep/framework";
import * as container from "./ItemsApp.container";
export interface Item { id: string; title: string; done: boolean }
export interface ItemsAppViewModel {
  readonly items: Item[];
  readonly loading: boolean;
  readonly note: string;
  toggle(id: string): void;
}
export class ItemsApp extends ViewElement<ItemsAppViewModel> {
  static container = container;
  render(vm: ItemsAppViewModel) {
    return html\`<h1>Items</h1>
      \${vm.loading
        ? html\`<p>Loading…</p>\`
        : html\`<ul>\${repeat(vm.items, (i) => i.id, (i) => html\`<li class=\${i.done ? "done" : "open"}><button @click=\${() => vm.toggle(i.id)}>\${i.title}</button></li>\`)}</ul>\`}
      <x-pill label=\${vm.note}></x-pill>\`;
  }
}`,
  "src/ItemsApp.container.ts": `export {};`,
  "public/api/items": JSON.stringify([{ id: "1", title: "Hello static", done: false }]),
  "src/ItemsAppViewModel.ts": `
import type { ItemsAppViewModel as ViewModel } from "./ItemsApp";
import { ItemsModel } from "./ItemsModel";
export class ItemsAppViewModel implements ViewModel {
  constructor(private model: ItemsModel) {}
  get items() { return this.model.items; }
  get loading() { return this.model.loading; }
  get note() { return this.model.note; }
  toggle(id: string) { this.model.toggle(id); }
}`,
  "src/ItemsModel.ts": `
import { isServerRender, type OnStart, type Snapshot } from "@earkeep/framework";
import type { Item } from "./ItemsApp";
interface State { items: Item[]; note: string }
export class ItemsModel implements OnStart, Snapshot<State> {
  items: Item[] = [];
  loading = true;
  note = "";
  #restored = false;
  snapshot(): State { return { items: this.items, note: this.note }; }
  restore(state: State) {
    this.items = state.items;
    this.note = state.note;
    this.loading = false;
    this.#restored = true;
  }
  async start() {
    if (location.pathname === "/broken") throw new Error("The items service is down");
    if (this.#restored) return;
    const response = await fetch("/api/items");
    this.items = await response.json();
    this.loading = false;
    try {
      await fetch("http://blocked.invalid/tracking");
      this.note = "reached another host";
    } catch {
      this.note = isServerRender() ? "rendered on the server" : "rendered in the browser";
    }
  }
  toggle(id: string) {
    const item = this.items.find((i) => i.id === id);
    if (item) item.done = !item.done;
  }
}`,
  "src/ui/Pill.ts": `
import { UIElement, html, css } from "@earkeep/framework";
export class Pill extends UIElement<{ label: string }> {
  static shadow = true;
  static styles = [css\`span { color: rgb(0, 128, 0); }\`];
  render({ label }: { label: string }) { return html\`<span>\${label}</span>\`; }
}`,
};

export interface Hits {
  server: number;
  browser: number;
  cookies: string[];
}

/** /api/items, answering with the session cookie in the first title. */
export function itemsApi(hits: Hits): Plugin {
  type Server = { middlewares: import("vite").Connect.Server };
  const serve = (server: Server) => {
    server.middlewares.use("/api/items", (req, res) => {
      if (req.headers["x-earkeep-render"]) hits.server++;
      else hits.browser++;
      const cookie = req.headers.cookie ?? "";
      hits.cookies.push(cookie);
      const session = /session=([^;]+)/.exec(cookie)?.[1] ?? "nobody";
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify([
          { id: "1", title: `Hello ${session}`, done: false },
          { id: "2", title: "Second", done: true },
        ]),
      );
    });
  };
  return { name: "items-api", configureServer: serve, configurePreviewServer: serve };
}
