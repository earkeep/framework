import type { Config } from "../config";
import type { Todo, TodoApi } from "./todo_model";

export class HttpTodoApi implements TodoApi {
  constructor(private config: Config) {}

  async list(signal?: AbortSignal): Promise<Todo[]> {
    const response = await fetch(`${this.config.apiUrl}/todos`, { signal });
    if (!response.ok) throw new Error(`GET /todos: ${response.status}`);
    return response.json();
  }

  async save(todos: Todo[]): Promise<void> {
    await fetch(`${this.config.apiUrl}/todos`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(todos),
    });
  }
}
