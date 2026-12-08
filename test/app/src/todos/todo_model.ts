import type { OnStart, Snapshot } from "@earkeep/framework";

export interface Todo {
  id: string;
  title: string;
  done: boolean;
  tags?: string[];
}

export interface TodoApi {
  list(signal?: AbortSignal): Promise<Todo[]>;
  save(todos: Todo[]): Promise<void>;
}

export class TodoModel implements OnStart, Snapshot<{ items: Todo[] }> {
  items: Todo[] = [];
  loading = false;
  #restored = false;

  constructor(private api: TodoApi) {} // no side effects here

  async start(signal: AbortSignal) {
    if (this.#restored) return;
    this.loading = true;
    try {
      this.items = await this.api.list(signal);
    } finally {
      this.loading = false;
    }
  }

  snapshot() {
    return { items: this.items };
  }

  restore(state: { items: Todo[] }) {
    this.items = state.items;
    this.#restored = true;
  }

  add(title: string) {
    this.items.push({ id: crypto.randomUUID(), title, done: false });
    this.#save();
  }

  toggle(id: string) {
    const todo = this.items.find((t) => t.id === id);
    if (todo) todo.done = !todo.done;
    this.#save();
  }

  rename(id: string, title: string) {
    const todo = this.items.find((t) => t.id === id);
    if (todo) todo.title = title;
    this.#save();
  }

  remove(id: string) {
    const index = this.items.findIndex((t) => t.id === id);
    if (index >= 0) this.items.splice(index, 1);
    this.#save();
  }

  #save() {
    void this.api.save(this.items);
  }
}
