import { value } from "@earkeep/framework/di";
import { nest, type Meta, type Story } from "@earkeep/framework/gallery";
import { TodoList, type TodoListViewModel } from "./TodoList";
import { TodoItem } from "./TodoItem";
import type { TodoApi } from "./TodoModel";
import { TodoListCompact } from "./TodoList.variants";

export default {
  title: "Components/Todo list",
  component: TodoList,
  rows: {
    States: ["Empty", "Loading", "WithItems"],
    Data: ["FromApi"],
  },
} satisfies Meta<typeof TodoList>;

const base: TodoListViewModel = {
  items: [], remaining: 0, loading: false, draft: "",
  add() {},
};

const row = nest(TodoItem, ({ todo }) => ({ title: todo.title, done: todo.done, tags: [], toggle() {}, edit() {} }));

export const Empty: Story<TodoListViewModel> = { vm: base };

export const Loading: Story<TodoListViewModel> = { vm: { ...base, loading: true } };

export const WithItems: Story<TodoListViewModel> = {
  vm: {
    ...base,
    remaining: 1,
    items: [
      { id: "1", title: "Buy milk", done: false },
      { id: "2", title: "Write docs", done: true },
    ],
  },
  nested: [row],
};

// A proposed version, shown next to WithItems for comparison
export const WithItemsCompact: Story<TodoListViewModel> = {
  ...WithItems,
  component: TodoListCompact,
  variantOf: "WithItems",
  variantLabel: "compact",
};

// The real containers and ViewModels, over a fake API
export const FromApi: Story<TodoListViewModel> = {
  container: [
    value<TodoApi>({ list: async () => [{ id: "1", title: "From the fake API", done: false }], save: async () => {} }),
  ],
};
