import type { ComponentClass, ViewElementClass } from "./element.ts";
import type { Binding } from "./container.ts";
import type { Dispose } from "./reactivity.ts";

export type Layout = "inline" | "fullscreen" | "page";

export interface Meta<C extends ComponentClass> {
  /** "Group/Name": the group heads the gallery index ("Components/Todo list"). */
  title: string;
  component: C;
  /** Canvas grid: row label → story names, left to right. Unlisted stories go to "Other". */
  rows?: Record<string, string[]>;
  /** Story order when there are no rows (named exports are otherwise in source order). */
  order?: string[];
  /** Sort weight of this canvas within its group. Lower comes first. Default 0. */
  rank?: number;
  layout?: Layout;
}

export interface StoryOptions {
  layout?: Layout;
  pageWidth?: number;
  frameSize?: { width: number; height: number };
  /** Show next to the named story as a proposed version. */
  variantOf?: string;
  variantLabel?: string;
  /** Render with another component class (the proposed version's code). */
  component?: ComponentClass;
  /** Drive the mounted story (animations, fake streams). Returns cleanup. */
  play?: (el: HTMLElement) => Dispose | void;
  /** Mount the story itself, over the real and fake services it lists: what `story()` makes. */
  mount?: (parent: Element) => Promise<{ element: HTMLElement; host: HTMLElement; dispose(): void }>;
}

/** A story of a view element. Exactly one of `vm` and `container` is set. */
export interface Story<VM extends object, P extends object = {}> extends StoryOptions {
  props?: P;
  /** A mock ViewModel, or a function that builds one. Made observable. */
  vm?: VM | (() => VM);
  /** Run the real containers with these bindings replaced, started before render. */
  container?: Binding[];
  /** ViewModels for child view elements rendered inside this story. */
  nested?: Nested[];
}

/** A story of a UI element. */
export interface UIStory<P extends object> extends StoryOptions {
  props: P;
}

export interface Nested {
  readonly view: ViewElementClass<any, any>;
  readonly vm: (props: any) => object;
}

/** The ViewModel for a child view element inside a story, built from the child's props. */
export function nest<VM extends object, P extends object>(view: ViewElementClass<VM, P>, vm: (props: P) => VM): Nested {
  return { view, vm: vm as (props: unknown) => object };
}

export type StoriesModule = { default: Meta<ComponentClass> } & Record<string, unknown>;
