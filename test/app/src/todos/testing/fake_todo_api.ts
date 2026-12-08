import type { Todo, TodoApi } from "../todo_model";

/** Not a candidate for auto-binding: it lives in a testing/ folder. */
export class FakeTodoApi implements TodoApi {
  calls = 0;
  saved: Todo[][] = [];

  constructor(private todos: Todo[] = []) {}

  async list(): Promise<Todo[]> {
    this.calls++;
    return JSON.parse(JSON.stringify(this.todos));
  }

  async save(todos: Todo[]): Promise<void> {
    this.saved.push(JSON.parse(JSON.stringify(todos)));
  }
}
