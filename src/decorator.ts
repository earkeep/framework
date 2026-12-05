// `@container<Provides, Needs>()`: types only, plus a no-op at run time. The Vite plugin erases the decorator
// and the import before any other tool sees them; if something imports it un-erased it does nothing.
//
// Provides: a tuple of classes (`import type`), constructing functions (`typeof backend`) and services modules
//           (`typeof import("./files.services.ts")`).
// Needs:    a tuple of the classes or interfaces the view takes from above.
// tsc checks, from the decorated class's own type:
//   (a) the view model type is met by Provides or Needs;
//   (b) every constructor parameter of a provided class, and every parameter of a provided function, is met by
//       Provides or Needs.
// What tsc cannot see: the views a template renders (the plugin checks those, and that Needs is exact).
//
// Error shape: the decorator's parameter resolves to `typeof View & { unmet: … }`, so the editor shows
//   { unmet: FilesBackend; of: "FilesModel" } entries.
// Caveats: tsc prints the first few unmet entries and then `...`; a need declared as an object type alias
// (such as `Backend`) is printed in full; two provided types that both fit one interface satisfy it silently
// (the plugin reports that).
import type { Lazy, Factory, Started } from "./di.ts";

type Any = any;
type Ctor = abstract new (...args: Any) => Any;
type Fn = (...args: Any) => Any;

/** What a provided member makes: a class its instance type, a function its return type, a module all its members'. */
type Made<M> = M extends Ctor
  ? InstanceType<M>
  : M extends Fn
    ? ReturnType<M>
    : M extends object
      ? { [K in keyof M]: M[K] extends Ctor | Fn ? Made<M[K]> : never }[keyof M]
      : never;

/** The parameters that must be given, up to the first optional one (an optional one has a default). */
type Required_<Ps extends readonly unknown[]> = Ps extends readonly [infer H, ...infer R] ? [H] | Required_<R> : never;
/** Lazy, Factory and Started wrap what they ask for: T. */
type Unwrap<T> = T extends Lazy<infer U> ? U : T extends Factory<infer U, Any> ? U : T extends Started<infer U> ? U : T;

/** One need of one provided member, labelled with its owner so a message names it. */
type Item<Need, Of> = Need extends [infer N] ? { need: N; alt: Unwrap<N>; of: Of } : never;
type ItemsOf<M> = M extends Ctor
  ? Item<Required_<ConstructorParameters<M>>, InstanceType<M>>
  : M extends Fn
    ? Item<Required_<Parameters<M>>, ReturnType<M>>
    : M extends object
      ? { [K in keyof M & string]: M[K] extends Ctor | Fn ? ItemsOfNamed<M[K], K> : never }[keyof M & string]
      : never;
type ItemsOfNamed<M, K extends string> = M extends Ctor
  ? Item<Required_<ConstructorParameters<M>>, K>
  : M extends Fn
    ? Item<Required_<Parameters<M>>, K>
    : never;

type Union<T extends readonly unknown[]> = T[number];
type Provided<P extends readonly unknown[]> = Union<{ [I in keyof P]: Made<P[I]> }>;
type Items<P extends readonly unknown[]> = Union<{ [I in keyof P]: ItemsOf<P[I]> }>;

/** The view model type, from the target's `ViewElement<VM, Props>` base. */
type VmOf<C> = C extends abstract new (...a: Any) => { "~types"?: { vm: infer VM } } ? VM : never;
type PropsOf<C> = C extends abstract new (...a: Any) => { "~types"?: { props: infer P } } ? P : never;

type Met<S, T> = [Extract<S, T>] extends [never] ? false : true;
type Both<S, T, A, O> = Met<S, T> extends true ? never : Met<S, A> extends true ? never : { unmet: T; of: O };
/** The unmet entries, each as an object so tsc prints `{ unmet: FilesBackend; of: "FilesModel" }`. */
type Unmet<R, S, Props> = R extends { need: infer T; alt: infer A; of: infer O }
  ? [T] extends [Props]
    ? [Props] extends [T]
      ? never // the view's own props: a `Props<P>` need is the view's own
      : Both<S, T, A, O>
    : Both<S, T, A, O>
  : never;

type Own<C, P extends readonly unknown[]> = Item<[VmOf<C>], "the view model"> | Items<P>;
/** The view's own `Props<P>` (never when it has none, so nothing is skipped). */
type Have<C> = unknown extends PropsOf<C> ? never : PropsOfBranded<PropsOf<C>>;
type PropsOfBranded<P> = import("./index.ts").Props<P & object>;

type Check<C, P extends readonly unknown[], N extends readonly unknown[]> = [Unmet<Own<C, P>, Provided<P> | Union<N>, Have<C>>] extends [
  never,
]
  ? unknown
  : { unmet: Unmet<Own<C, P>, Provided<P> | Union<N>, Have<C>> };

/** `@container<[…provides], [needs…]>()` on a view class. */
export function container<P extends readonly unknown[], N extends readonly unknown[]>() {
  return <C extends abstract new (...args: Any) => HTMLElement>(target: C & Check<C, P, N>, _context: ClassDecoratorContext): void => {
    void target;
  };
}

/** The unmet entries of one view's declaration (without a decorator), or never. */
export type UnmetOf<C, P extends readonly unknown[], N extends readonly unknown[]> = Unmet<Own<C, P>, Provided<P> | Union<N>, Have<C>>;
/** What the declared Needs must cover after Provides alone (before the children a template renders). */
export type NeedsOf<C, P extends readonly unknown[]> = Unmet<Own<C, P>, Provided<P>, Have<C>>;
/** Declared Needs that nothing in the view itself asks for. Exact only for a view with no children. */
export type UnusedNeeds<C, P extends readonly unknown[], N extends readonly unknown[]> = {
  [I in keyof N]: true extends (
    NeedsOf<C, P> extends infer R ? (R extends { unmet: infer T } ? ([N[I]] extends [T] ? true : never) : never) : never
  )
    ? never
    : { unused: N[I] };
}[number];

/** Every view's declaration, filled by the declarations the plugin generates (module augmentation):
 * `{ view: typeof FilesView; provides: [...]; needs: [...] }` per entry. */
export interface ViewGraph {}

/** The declaration of view class `V`, or never when it is not registered. */
export type DeclaredOf<V extends abstract new (...a: Any) => Any> = Extract<ViewGraph[keyof ViewGraph], { view: V }>;
