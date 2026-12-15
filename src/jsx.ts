/**
 * The types of JSX as a second syntax for templates (`jsxImportSource: "@earkeep/framework"`): what each element
 * takes, with the events typed, the props of a framework element read from its Props interface, and `class` and
 * `style` taking what a binding takes. Types only; the names a JSX attribute becomes are in `jsx_names.ts`.
 */

import type { DeclaredEvent } from "./element.ts";
import type { Ref, Template } from "./template.ts";

/** A `class` value: a string, or an array or object that maps the way a binding's does (TPL-20). */
export type ClassValue = string | number | false | null | undefined | readonly ClassValue[] | { readonly [name: string]: unknown };

/** A `style` value: the text, or a record whose camelCase names are written in kebab case (TPL-20). */
export type StyleValue = string | { readonly [property: string]: string | number | false | null | undefined };

/** A listener: a function, or an object with `handleEvent`. `currentTarget` is the element that has it. */
export type EventHandler<E extends Event, T> =
  ((event: E & { readonly currentTarget: T }) => unknown) | { handleEvent(event: E): unknown } | null | undefined;

/** A listener that is a function only. */
type FunctionHandler<E extends Event, T> = ((event: E & { readonly currentTarget: T }) => unknown) | null | undefined;

/** The event names, each also with modifiers after a `$` (`on:click$prevent$stop`); the build checks the modifiers.
 * Where a catch-all `on:${string}` listener type also matches the modified names (`FnOnly`), they take functions only: two
 * index signatures that apply to one name are intersected, and TypeScript cannot type a handler's parameter from an
 * intersection of an `any` handler and a typed one when an object with `handleEvent` is among the alternatives. */
type EventKeys<T, Prefix extends string, FnOnly extends boolean = false> = {
  [K in keyof HTMLElementEventMap as `${Prefix}${K & string}`]?: EventHandler<HTMLElementEventMap[K], T>;
} & {
  [K in keyof HTMLElementEventMap as `${Prefix}${K & string}$${string}`]?: FnOnly extends true
    ? FunctionHandler<HTMLElementEventMap[K], T>
    : EventHandler<HTMLElementEventMap[K], T>;
};

/** `on:click={fn}` and the rest of the events, named as the DOM names them; `document:keydown` and `window:resize`
 * listen on the document or window while the element is drawn; any other `on:name` is an event of its own. */
export type Events<T> = EventKeys<T, "on:"> &
  EventKeys<T, "document:"> &
  EventKeys<T, "window:"> & {
    // An event no name above says: any function, its event typed by the one who knows the event.
    [name: `on:${string}`]: unknown;
    [name: `document:${string}`]: unknown;
    [name: `window:${string}`]: unknown;
  };

/** What an element that declares events takes for listeners: the DOM's by name, `document:` and `window:` as before, and
 * `on:name` for each declared event, its handler given the `CustomEvent` with that detail. Any other `on:name` is an event
 * of a descendant that bubbles up (an event bubbles by default), and is not one this element can name: its handler is
 * given an `any` event, so a misspelt name is not caught here (the build catches it, in `html` and JSX alike, EL-14, BLD-6). That catch-all, and
 * every name with modifiers (`on:pick$stop`), take a function only, not an object with `handleEvent` (see `EventKeys`);
 * the catch-all is an index signature, so an object is refused for every `on:` name on such an element. */
export type DeclaredEvents<T, D> = EventKeys<T, "on:", true> &
  EventKeys<T, "document:"> &
  EventKeys<T, "window:"> & {
    [name: `document:${string}`]: unknown;
    [name: `window:${string}`]: unknown;
    [name: `on:${string}`]: ((event: any) => unknown) | null | undefined;
  } & { [K in keyof D & string as `on:${K}`]?: EventHandler<DeclaredEvent<D[K]>, T> } & {
    [K in keyof D & string as `on:${K}$${string}`]?: FunctionHandler<DeclaredEvent<D[K]>, T>;
  };

/** The events a framework element declares, `{}` for one that declares none. */
type EventsOf<I> = I extends { readonly "~types"?: infer Types } ? (NonNullable<Types> extends { events: infer E } ? E : {}) : {};

type Primitive = string | number | boolean | null | undefined;
type Equal<A, B> = (<G>() => G extends A ? 1 : 2) extends <G>() => G extends B ? 1 : 2 ? true : false;
/** Properties of the DOM that are not attributes, or are written another way. */
type Skip = "classname" | "innerhtml" | "outerhtml" | "textcontent" | "innertext" | "outertext" | "nodevalue" | "htmlfor" | "ref" | "slot";

/** The writable primitive properties of an element, by their lower-case names: the attributes (`tabindex`, `readonly`).
 * A boolean one is there or not, so it is written bare; `bool:name={flag}` toggles it. */
export type Attributes<T> = {
  [
    K in keyof T as K extends string
      ? T[K] extends Primitive
        ? Equal<{ [Q in K]: T[K] }, { readonly [Q in K]: T[K] }> extends true
          ? never
          : Lowercase<K> extends Skip
            ? never
            : Lowercase<K>
        : never
      : never
  ]?: AttributeValue<Lowercase<K & string>, T[K]>;
};

/** A boolean attribute is there or not, so it is written bare; the enumerated ones that look boolean take their text too,
 * and a number may be written as text, as in markup. */
type AttributeValue<K extends string, V> = V extends boolean
  ? K extends "spellcheck" | "draggable" | "translate"
    ? V | "true" | "false" | "yes" | "no"
    : true | ""
  : V extends number
    ? V | `${number}`
    : V;

/** What `ref` takes: an object from `createRef()` made for this element or a wider type, or a function called with
 * the element, then with null. A ref made for another element (`createRef<HTMLInputElement>()` on a `<div>`) is a type error. */
export type RefValue<T extends Element> =
  { readonly value: unknown; readonly "~set"?: (element: T | null) => void } | ((el: T | null) => void);

/** Children of an element: text, numbers, templates, arrays of them, and nothing. */
export type Children = unknown;

/** What every element takes: what a binding takes of `class` and `style`, `ref`, children, and the attributes a template
 * writes by pattern. A plain name is an attribute; `prop:name` sets a property and `bool:name` a boolean attribute. */
export interface Common<T extends Element> extends Shared<T> {
  [name: `prop:${string}`]: unknown;
  [name: `bool:${string}`]: unknown;
}

/** What every element takes with no namespace to choose: a framework element adds the `prop:` and `bool:` names it declares. */
export interface Shared<T extends Element> {
  class?: ClassValue;
  style?: StyleValue;
  for?: string;
  slot?: string;
  ref?: RefValue<T>;
  /** Two-way binding to a path that can be assigned: the build picks the property and the event (`templates.html#bind`). */
  bind?: unknown;
  children?: Children;
  [name: `data-${string}`]: unknown;
  [name: `aria-${string}`]: string | number | boolean | null | undefined;
}

/** The attributes of an HTML element, from its DOM type. */
export type HtmlAttributes<T extends HTMLElement> = Attributes<T> & Events<T> & Common<T>;

/** An SVG element: any attribute, the names being case-sensitive (`viewBox`), with the common ones typed. */
export type SvgAttributes<T extends SVGElement> = Events<T> & Common<T> & { [name: string]: unknown };

type Plain = string | number | boolean;
type RequiredKeys<P> = { [K in keyof P]-?: {} extends Pick<P, K> ? never : K }[keyof P];
type Intersect<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;
/** A required prop is given by its name, `prop:name` or, for a boolean, `bool:name`. */
type RequiredForms<P, K extends keyof P> =
  | PlainFor<P, K>
  | { [Q in K & string as `prop:${Q}`]: P[K] }
  | (NonNullable<P[K]> extends boolean ? { [Q in K & string as `bool:${Q}`]: unknown } : never);
/** The `forms` of an intersection of `{ forms }`: each member's, all at once. */
type Forms<I> = I extends { forms: unknown } ? I["forms"] : never;
type PlainFor<P, K extends keyof P> = NonNullable<P[K]> extends Plain ? { [Q in K]: P[K] extends boolean ? true | "" : P[K] } : never;

/** The props a Props interface declares, as a template writes them: `name` for the ones an attribute can carry
 * (a string, number or boolean), `prop:name` for any, which is the `.name` of a template. A required one is
 * given in one of the two. */
export type PropAttributes<P> = {
  [K in keyof P as K extends string ? (NonNullable<P[K]> extends Plain ? K : never) : never]?: P[K] extends boolean | undefined
    ? true | "" | undefined
    : P[K];
} & { [K in keyof P as K extends string ? `prop:${K}` : never]?: P[K] } & {
  [K in keyof P as K extends string ? (NonNullable<P[K]> extends boolean ? `bool:${K}` : never) : never]?: unknown;
} & ([RequiredKeys<P>] extends [never]
    ? unknown
    : Forms<Intersect<{ [K in RequiredKeys<P>]-?: { forms: RequiredForms<P, K> } }[RequiredKeys<P>]>>);

/** What a framework element takes: the props its Props interface declares, and what any element takes. */
export type ComponentAttributes<C> = C extends abstract new (...args: never) => infer I
  ? I extends HTMLElement
    ? (I extends { readonly "~types"?: infer Types }
        ? NonNullable<Types> extends { props: infer P }
          ? PropAttributes<P>
          : unknown
        : unknown) &
        ([keyof EventsOf<I>] extends [never] ? Events<I> : DeclaredEvents<I, EventsOf<I>>) &
        Shared<I> &
        Attributes<HTMLElement>
    : never
  : never;

export declare namespace JSX {
  /** What a JSX expression is: the template an `html` template returns. */
  type Element = Template;
  /** A framework element's class, drawn as `<ButtonElement …/>`. */
  interface ElementClass extends HTMLElement {}
  /** What a tag may be: a tag name or an element's class. A function is no component here: markup that grows logic is an
   * element, and markup without any is a function that returns a template, called as one. */
  type ElementType = keyof IntrinsicElements | (abstract new (...args: never) => HTMLElement);
  interface ElementChildrenAttribute {
    children: {};
  }
  type LibraryManagedAttributes<C, P> = [ComponentAttributes<C>] extends [never] ? P : ComponentAttributes<C>;
  type IntrinsicElements = {
    [K in keyof HTMLElementTagNameMap]: HtmlAttributes<HTMLElementTagNameMap[K]>;
  } & {
    [K in keyof SVGElementTagNameMap as K extends keyof HTMLElementTagNameMap ? never : K]: SvgAttributes<SVGElementTagNameMap[K]>;
  } & {
    /** An element another module defines, drawn by its tag: any attribute. */
    [tag: `${string}-${string}`]: HtmlAttributes<HTMLElement> & { [name: string]: unknown };
  };
}
