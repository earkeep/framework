import { fake, story } from "@earkeep/framework/testing";
import { nest, type Meta, type Story } from "@earkeep/framework/gallery";
import { TodoList, type TodoListViewModel } from "./todo_list";
import { TodoItem } from "./todo_item";
import type { TodoApi } from "./todo_model";
import { TodoListCompact } from "./todo_list.variants";
import * as app from "../todo_app.services";

export default {
  title: "Components/Todo list",
  component: TodoList,
  rows: {
    States: ["Empty", "Loading", "WithItems"],
    Data: ["FromApi"],
  },
} satisfies Meta<typeof TodoList>;

const base: TodoListViewModel = {
  items: [],
  remaining: 0,
  loading: false,
  draft: "",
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

// The app's real services and view models, over a fake API
export const FromApi = story(TodoList, {
  real: [app],
  fakes: [fake<TodoApi>({ list: async () => [{ id: "1", title: "From the fake API", done: false }], save: async () => {} })],
});
