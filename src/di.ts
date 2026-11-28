export { value, InjectEvent } from "./container.ts";
export type { Binding, Container, Token } from "./container.ts";

/** Injected in place of `T` when a fresh instance is needed per call. */
export interface Factory<T, P extends object = {}> {
  create(props: P): T;
}

/** Injected in place of `T` to defer construction until the first get(). Breaks dependency cycles. */
export interface Lazy<T> {
  get(): T;
}
