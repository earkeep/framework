import type { TodoApi } from "../todos/TodoModel";
import { HttpTodoApi } from "../todos/HttpTodoApi";

export const todoApi = (impl: HttpTodoApi): TodoApi => impl;
