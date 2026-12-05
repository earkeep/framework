export { value, InjectEvent } from "./container.ts";
export type { Binding, Container, Token } from "./container.ts";

/** Type-only brands: `Lazy`, `Factory`, `Props` and `Started` match structurally otherwise (a class with
 * `create()` would look like a `Factory`), and the `container` decorator's checks must be exact. Never set at run time. */
declare const LAZY: unique symbol;
declare const FACTORY: unique symbol;
declare const STARTED: unique symbol;
export declare const PROPS_BRAND: unique symbol;

/** Injected in place of `T` when a fresh instance is needed per call. */
export interface Factory<T, P extends object = {}> {
  readonly [FACTORY]: T;
  create(props: P): T;
}

/** Injected in place of `T` to defer construction until the first get(). Breaks dependency cycles. */
export interface Lazy<T> {
  readonly [LAZY]: T;
  get(): T;
}

/** Injected in place of `T`, which it makes available as `instance`: opt in to waiting for another model's
 * start(). `started` settles with that model's start() (rejecting if it fails). Without it a model's start() only
 * runs after the start() of the models it depends on has been called, not finished. */
export interface Started<T> {
  readonly [STARTED]: T;
  readonly instance: T;
  readonly started: Promise<void>;
}
