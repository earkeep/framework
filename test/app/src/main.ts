// The dev server's page: the todo app over the in-memory HTTP API (vite.config.ts). The API is the app's boundary.
import { provide } from "@earkeep/framework";
import { HttpTodoApi } from "./todos/http_todo_api";
import type { TodoApi } from "./todos/todo_model";
import type { Config } from "./config";

const config: Config = { apiUrl: import.meta.env.VITE_API_URL ?? "/api" };
provide<TodoApi>(document.body, new HttpTodoApi(config));
document.body.append(document.createElement("x-todo-app"));
