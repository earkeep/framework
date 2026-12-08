import type { Meta, Story } from "@earkeep/framework/gallery";
import { TodoItem, type TodoItemViewModel, type TodoItemProps } from "./todo_item";

export default {
  title: "Components/Todo item",
  component: TodoItem,
} satisfies Meta<typeof TodoItem>;

export const Default: Story<TodoItemViewModel, TodoItemProps> = {
  props: { todo: { id: "x", title: "Fallback item", done: false } },
  vm: { title: "Fallback item", done: false, tags: ["story"], toggle() {}, edit() {} },
};

export const Done: Story<TodoItemViewModel, TodoItemProps> = {
  props: { todo: { id: "x", title: "Done item", done: true } },
  vm: { title: "Done item", done: true, tags: [], toggle() {}, edit() {} },
};
