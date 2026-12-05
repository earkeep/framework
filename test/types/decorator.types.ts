// Type tests: run by `tsc --noEmit` (npm run typecheck). @ts-expect-error marks what must fail.
import { container, ViewElement, html, type Lazy, type Factory, type Props, type Started } from "@earkeep/framework";
import type { Backend, Model } from "./types.ts";
import type { XModel, makeBackend } from "./fixtures/x.services.ts";

class Impl implements Model {
  name = "impl";
}
class NeedsBackend {
  constructor(readonly backend: Backend) {}
}
class NeedsLazy {
  constructor(readonly model: Lazy<Model>) {}
}
class NeedsFactory {
  constructor(readonly make: Factory<Model>) {}
}
class NeedsStarted {
  constructor(readonly model: Started<Model>) {}
}
class ModelFactoryLike {
  create() {
    return new Impl();
  }
}
class NeedsFake {
  constructor(readonly make: ModelFactoryLike) {}
}
interface VmProps {
  readonly title: string;
}
class NeedsProps {
  constructor(readonly props: Props<VmProps>) {}
}
class Defaults {
  constructor(readonly backend: Backend = { call: () => 2 }) {}
}

// The view model is met by Needs, by a provided class implementing it.
@container<[], [Model]>()
export class ViewA extends ViewElement<Model> {
  render() {
    return html``;
  }
}
@container<[typeof Impl], []>()
export class ViewB extends ViewElement<Model> {
  render() {
    return html``;
  }
}
// @ts-expect-error the view model is unmet
@container<[], []>()
export class ViewC extends ViewElement<Model> {
  render() {
    return html``;
  }
}

// A provided class's parameters, a provided function, a services module.
@container<[typeof XModel], [Backend]>()
export class ViewD extends ViewElement<Model> {
  render() {
    return html``;
  }
}
// @ts-expect-error XModel needs Backend
@container<[typeof XModel], []>()
export class ViewE extends ViewElement<Model> {
  render() {
    return html``;
  }
}
@container<[typeof makeBackend, typeof XModel], []>()
export class ViewF extends ViewElement<Model> {
  render() {
    return html``;
  }
}
@container<[typeof import("./fixtures/x.services.ts")], []>()
export class ViewG extends ViewElement<Model> {
  render() {
    return html``;
  }
}
// @ts-expect-error NeedsBackend needs Backend
@container<[typeof NeedsBackend, typeof Impl], []>()
export class ViewH extends ViewElement<Model> {
  render() {
    return html``;
  }
}

// Optional parameters (a default) are skipped.
@container<[typeof Defaults, typeof Impl], []>()
export class ViewI extends ViewElement<Model> {
  render() {
    return html``;
  }
}

// Lazy, Factory, Started ask for T.
@container<[typeof NeedsLazy, typeof Impl], []>()
export class ViewJ extends ViewElement<Model> {
  render() {
    return html``;
  }
}
// @ts-expect-error Lazy<Model> asks for Model, which nothing provides
@container<[typeof NeedsLazy], [Backend]>()
export class ViewK extends ViewElement<Backend> {
  render() {
    return html``;
  }
}
@container<[typeof NeedsFactory, typeof NeedsStarted, typeof Impl], []>()
export class ViewL extends ViewElement<Model> {
  render() {
    return html``;
  }
}
// Brands: a class with create() is not a Factory<Model>, so it is a need of its own.
// @ts-expect-error ModelFactoryLike is not met by Model
@container<[typeof NeedsFake, typeof Impl], []>()
export class ViewM extends ViewElement<Model> {
  render() {
    return html``;
  }
}
@container<[typeof NeedsFake, typeof Impl], [ModelFactoryLike]>()
export class ViewN extends ViewElement<Model> {
  render() {
    return html``;
  }
}
// A Props need is never unmet: the props are those of the view that asks (a row of the view that provides it).
@container<[typeof NeedsProps, typeof Impl], []>()
export class ViewO extends ViewElement<Model, VmProps> {
  render() {
    return html``;
  }
}
// Not the view's own props either: a child view asks, and the plugin checks which.
@container<[typeof NeedsProps, typeof Impl], []>()
export class ViewP extends ViewElement<Model> {
  render() {
    return html``;
  }
}
