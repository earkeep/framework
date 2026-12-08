/**
 * The types of JSX as a second syntax for templates (`jsxImportSource: "@earkeep/framework"`): what each element
 * takes, with the events typed, the props of a framework element read from its Props interface, and `class` and
 * `style` taking what a binding takes. Types only; the names a JSX attribute becomes are in `jsx_names.ts`.
 */

import type { Ref, Template } from "./template.ts";

/** A `class` value: a string, or an array or object that maps the way a binding's does (TPL-20). */
export type ClassValue = string | number | false | null | undefined | readonly ClassValue[] | { readonly [name: string]: unknown };

/** A `style` value: the text, or a record whose camelCase names are written in kebab case (TPL-20). */
export type StyleValue = string | { readonly [property: string]: string | number | false | null | undefined };

/** A listener: a function, or an object with `handleEvent`. `currentTarget` is the element that has it. */
export type EventHandler<E extends Event, T> =
  ((event: E & { readonly currentTarget: T }) => unknown) | { handleEvent(event: E): unknown } | null | undefined;

/** Event names with more than one word, as the attribute spells them: `onPointerDown` listens to `pointerdown`. */
interface Words {
  dblclick: "DblClick";
  auxclick: "AuxClick";
  contextmenu: "ContextMenu";
  keydown: "KeyDown";
  keyup: "KeyUp";
  keypress: "KeyPress";
  mousedown: "MouseDown";
  mouseup: "MouseUp";
  mousemove: "MouseMove";
  mouseenter: "MouseEnter";
  mouseleave: "MouseLeave";
  mouseover: "MouseOver";
  mouseout: "MouseOut";
  pointerdown: "PointerDown";
  pointerup: "PointerUp";
  pointermove: "PointerMove";
  pointerenter: "PointerEnter";
  pointerleave: "PointerLeave";
  pointerover: "PointerOver";
  pointerout: "PointerOut";
  pointercancel: "PointerCancel";
  gotpointercapture: "GotPointerCapture";
  lostpointercapture: "LostPointerCapture";
  touchstart: "TouchStart";
  touchend: "TouchEnd";
  touchmove: "TouchMove";
  touchcancel: "TouchCancel";
  focusin: "FocusIn";
  focusout: "FocusOut";
  beforeinput: "BeforeInput";
  dragstart: "DragStart";
  dragend: "DragEnd";
  dragenter: "DragEnter";
  dragleave: "DragLeave";
  dragover: "DragOver";
  animationstart: "AnimationStart";
  animationend: "AnimationEnd";
  animationiteration: "AnimationIteration";
  transitionstart: "TransitionStart";
  transitionend: "TransitionEnd";
  transitionrun: "TransitionRun";
  transitioncancel: "TransitionCancel";
  loadeddata: "LoadedData";
  loadedmetadata: "LoadedMetadata";
  loadstart: "LoadStart";
  timeupdate: "TimeUpdate";
  volumechange: "VolumeChange";
  canplay: "CanPlay";
  canplaythrough: "CanPlayThrough";
  durationchange: "DurationChange";
  ratechange: "RateChange";
  selectionchange: "SelectionChange";
  selectstart: "SelectStart";
  fullscreenchange: "FullscreenChange";
  visibilitychange: "VisibilityChange";
  securitypolicyviolation: "SecurityPolicyViolation";
  slotchange: "SlotChange";
  formdata: "FormData";
  cuechange: "CueChange";
  compositionstart: "CompositionStart";
  compositionupdate: "CompositionUpdate";
  compositionend: "CompositionEnd";
  beforetoggle: "BeforeToggle";
  beforematch: "BeforeMatch";
  scrollend: "ScrollEnd";
  loadend: "LoadEnd";
  animationcancel: "AnimationCancel";
}

type Pascal<K extends string> = K extends keyof Words ? Words[K] : Capitalize<K>;

type EventKeys<T, Prefix extends string> = {
  [K in keyof HTMLElementEventMap as `${Prefix}on${Pascal<K & string>}`]?: EventHandler<HTMLElementEventMap[K], T>;
};

/** `onClick={fn}` and the rest of the events; `document:onKeyDown` and `window:onResize` listen on the document or
 * window while the element is drawn; `on:name` is any other event. */
export type Events<T> = EventKeys<T, ""> &
  EventKeys<T, "document:"> &
  EventKeys<T, "window:"> & { [name: `on:${string}`]: EventHandler<Event, T> };

type Primitive = string | number | boolean | null | undefined;
type Equal<A, B> = (<G>() => G extends A ? 1 : 2) extends <G>() => G extends B ? 1 : 2 ? true : false;
/** Properties of the DOM that are not attributes, or are written another way. */
type Skip = "classname" | "innerhtml" | "outerhtml" | "textcontent" | "innertext" | "outertext" | "nodevalue" | "htmlfor" | "ref" | "slot";

/** The writable primitive properties of an element, by their lower-case names: the attributes (`tabindex`, `readonly`). */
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
  ]?: T[K];
};

/** What `ref` takes: an object from `createRef()`, or a function called with the element, then with null. */
export type RefValue<T extends Element> = Ref<T> | ((el: T | null) => void);

/** Children of an element: text, numbers, templates, arrays of them, and nothing. */
export type Children = unknown;

/** What every element takes: what a binding takes of `class` and `style`, `ref`, children, and the attributes a template
 * writes by pattern. `prop:name` sets a property, `attr:name` an attribute whatever the element declares, `bool:name`
 * a boolean attribute. */
export interface Common<T extends Element> {
  class?: ClassValue;
  style?: StyleValue;
  for?: string;
  slot?: string;
  ref?: RefValue<T>;
  children?: Children;
  [name: `data-${string}`]: unknown;
  [name: `aria-${string}`]: string | number | boolean | null | undefined;
  [name: `prop:${string}`]: unknown;
  [name: `attr:${string}`]: Primitive;
  [name: `bool:${string}`]: unknown;
}

/** The attributes of an HTML element, from its DOM type. */
export type HtmlAttributes<T extends HTMLElement> = Attributes<T> & Events<T> & Common<T>;

/** An SVG element: any attribute, the names being case-sensitive (`viewBox`), with the common ones typed. */
export type SvgAttributes<T extends SVGElement> = Events<T> & Common<T> & { [name: string]: unknown };

/** What a framework element takes: the props its Props interface declares, and what any element takes. */
export type ComponentAttributes<C> = C extends abstract new (...args: never) => infer I
  ? I extends HTMLElement
    ? (I extends { readonly "~types"?: infer Types } ? (NonNullable<Types> extends { props: infer P } ? P : unknown) : unknown) &
        Events<I> &
        Common<I> &
        Attributes<HTMLElement>
    : never
  : never;

export declare namespace JSX {
  /** What a JSX expression is: the template an `html` template returns. */
  type Element = Template;
  /** A framework element's class, drawn as `<ButtonElement …/>`. */
  interface ElementClass extends HTMLElement {}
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
