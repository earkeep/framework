export { ViewElement, UIElement } from "./element.ts";
export type {
  OnConnect,
  OnDisconnect,
  ViewElementClass,
  UIElementClass,
  ComponentClass,
  Rest,
  RestProps,
  EventMap,
  EmitInit,
  EmitArgs,
} from "./element.ts";
import type { PROPS_BRAND } from "./di.ts";
import type { RestProps } from "./element.ts";
export { container } from "./decorator.ts";
export type { ViewGraph, DeclaredOf, UnmetOf, NeedsOf, UnusedNeeds } from "./decorator.ts";
export type { Lazy, Factory, Started } from "./di.ts";
export { provide } from "./provide.ts";
export { assignedNodes, given } from "./slots.ts";
export { watch, effect, selector } from "./reactivity.ts";
export { every, after } from "./timers.ts";
export { flush } from "./scheduler.ts";
export type { Dispose, LifetimeOptions } from "./reactivity.ts";
export { html, css, repeat, choose, unsafeHTML, unsafeSVG, createRef } from "./template.ts";
export type { Template, Ref } from "./template.ts";
export { spread } from "./spread.ts";
export type { SpreadProps, SpreadResult } from "./spread.ts";
export { isServerRender } from "./server_render.ts";

/** The props of the view element an instance is created for. Observable at runtime. */
export type Props<P extends object> = Readonly<P> & RestProps & { readonly [PROPS_BRAND]: P };

export interface OnStart {
  /** First work: loading, listeners, sockets. Runs after the start() of the models this one depends on.
      `signal` is aborted when the container stops, also while start() is still running. */
  start(signal: AbortSignal): void | Promise<void>;
}

export interface OnStop {
  /** Release what start() acquired. Runs before the stop() of the models this one depends on. */
  stop(): void | Promise<void>;
}

/** Lets a model hand its state from the server render to the browser. */
export interface Snapshot<T> {
  /** On the server, after rendering. */
  snapshot(): T;
  /** In the browser, before start(). */
  restore(state: T): void;
}
