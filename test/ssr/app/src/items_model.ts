import { isServerRender, type OnStart, type OnStop, type Snapshot, watch } from "@earkeep/framework";
import { clock } from "./ui/clock_face";
import type { Item } from "./items_app";

interface State {
  items: Item[];
  note: string;
  user: string;
}

/** Stopped models, by user: what a test reads to see a render released its page. */
export const stopped: string[] = [];

/** What each page's effect saw when the shared clock changed: the clock, the page's path. */
export const observed: { now: number; path: string }[] = [];

export class ItemsModel implements OnStart, OnStop, Snapshot<State> {
  items: Item[] = [];
  loading = true;
  note = "";
  user = "";
  #restored = false;

  snapshot(): State {
    return { items: this.items, note: this.note, user: this.user };
  }

  restore(state: State) {
    this.items = state.items;
    this.note = state.note;
    this.user = state.user;
    this.loading = false;
    this.#restored = true;
  }

  async start() {
    if (location.pathname === "/broken") throw new Error("The items service is down");
    // Made in its page, so it runs there even when the shared clock changes outside every page.
    watch(
      () => clock.now,
      (now) => {
        observed.push({ now, path: location.pathname });
        void fetch("/effect").catch(() => {});
      },
    );
    if (this.#restored) return;
    // Who the page is for: from the cookie the visitor sent, which the page's own requests carry too.
    this.user = /session=([^;]+)/.exec(document.cookie)?.[1] ?? "nobody";
    const response = await fetch("/api/items");
    this.items = await response.json();
    this.loading = false;
    try {
      await fetch("http://blocked.invalid/tracking");
      this.note = "reached another host";
    } catch {
      this.note = isServerRender() ? "rendered on the server" : "rendered in the browser";
    }
    // Left running: the render clears it.
    setInterval(() => {}, 1000);
  }

  stop() {
    stopped.push(this.user);
  }

  toggle(id: string) {
    const item = this.items.find((i) => i.id === id);
    if (item) item.done = !item.done;
  }
}
