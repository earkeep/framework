/** The shapes the analysis hands between its parts: what it finds (classes, components, services, what a view uses of
 * its ViewModel) and what each part needs of the project, so that no part imports another for a type. */
import type ts from "typescript";
import type { Creations } from "./creates.ts";

export type PropKind = "string" | "number" | "boolean" | "other";

export type DepSpec =
  | { kind: "token"; token: string }
  | { kind: "props"; token?: string }
  | { kind: "lazy"; token: string }
  | { kind: "factory"; token: string }
  | { kind: "started"; token: string }
  | { kind: "unresolved"; text: string };

export interface ClassInfo {
  name: string;
  file: string;
  token: string;
  node: ts.ClassDeclaration;
  exported: boolean;
  abstract: boolean;
  /** May be auto-bound: not in stories, tests or testing/ folders. */
  candidate: boolean;
  base?: ClassInfo;
  /** Extends something that is neither a user class nor a framework element (HTMLElement, Error…). */
  extendsOther: boolean;
  frameworkBase?: { kind: "view" | "ui"; typeArgs: readonly ts.TypeNode[] };
  ownImplements: string[];
  ownDeps: DepSpec[] | null;
  /** `static eager = true`: created and started when the overlay that provides it is ready. */
  ownEager: boolean;
}

/** How a check reports: a build error, a warning (the build goes on), or not at all. */
export type Severity = "error" | "warn" | "off";

/** The checks of how handlers and props are written, each with the severity it reports at (BLD-13 to BLD-15). */
export interface Checks {
  /** BLD-13: a function given as a prop. */
  functionProps: Severity;
  /** BLD-15: a ViewModel that takes an event, a by-path handler that cannot take one. */
  eventFreeHandlers: Severity;
  /** BLD-14: an arrow function or function expression as an event handler. */
  closureHandlers: Severity;
  /** BLD-22: a getter that reads only `#` fields. */
  privateGetters: Severity;
}

export interface ComponentInfo {
  cls: ClassInfo;
  kind: "view" | "ui";
  tag: string;
  customTag: boolean;
  vmToken?: string;
  propsToken?: string;
  props: Record<string, PropKind>;
  /** The type of each prop, as written. */
  propTypes: Record<string, ts.Type>;
  /** The events it declares (`UIElement<Props, Events>`), each as the `CustomEvent` type a handler receives. */
  events: Record<string, ts.Type>;
  templateTags: string[];
  /** The `@container<Provides, Needs>()` declaration, when the view has one (the overlay design). */
  declared?: Declared;
}

export interface Analysis {
  classes: ClassInfo[];
  byFileAndName: Map<string, ClassInfo>;
  components: ComponentInfo[];
  componentsByClass: Map<ClassInfo, ComponentInfo>;
  recipes: Map<string, { cls: ClassInfo; deps: DepSpec[] }>;
  root: ComponentInfo | null;
  /** The other framework elements index.html names beside the root: loaded with the page like the root. */
  pageElements: ComponentInfo[];
  /** The root, then the other elements of index.html that are in no view (a view or a UI element each): DI-17 holds each of them. */
  topLevel: ComponentInfo[];
  /** The elements index.html puts inside a view, by that view: its children as much as those of its template, so what they
   * need is what the view needs. */
  pageChildren: Map<ComponentInfo, ComponentInfo[]>;
  stories: { file: string; order: string[] }[];
  errors: string[];
  /** Findings of the checks set to warn: the build reports them and goes on. */
  warnings: string[];
  /** The severity each check reports at. */
  checks: Checks;
  /** What each view reads, writes and calls on its ViewModel interface (VW-13), one entry per view element. */
  viewModelUse: ViewModelUse[];
  /** Services files, declared containers and the Needs derived for every element. */
  services: ServicesAnalysis;
  /** A view model an ancestor provides at runtime (`external`), which no overlay builds. */
  isExternal(token: string): boolean;
  /** What code makes or mounts (`new`, `createElement`, a class handed to `provide`, a function that does), and what the
   * entry modules and HTML pages put in the page (`src/vite/creates.ts`). Worked out on the first call: the graph asks. */
  creations(): Creations;
  /** The app a source file belongs to (a folder of the `apps` option), or "" for a file no app owns (a package's). */
  scopeOf(file: string): string;
  /** The element a template in `fromFile` draws with `tag`. Where apps define the same tag, that of the file's own app
   * (a package's file: a package's); where one element has the tag, that one. */
  componentForTag(tag: string, fromFile: string): ComponentInfo | undefined;
  /** What the manifest and a component's meta call the element: its tag, or, where apps define the same tag, the tag
   * and the class token. */
  viewKey(c: ComponentInfo): string;
}

export interface ProjectOptions {
  include: string;
  /** Of the files `include` matches, those to scan, by path (absolute, with forward slashes) and text. Asked again when
   * a file is added or changes, so an edit can bring a file in or take it out. */
  filter?: (file: string, code: string) => boolean;
  stories: string;
  tagPrefix: string;
  mode: string;
  /** View-model tokens an ancestor provides at runtime: by name, full token, or a token prefix ending in "*". */
  external?: string[];
  /** Tokens the app's entry supplies to the root view (`provide<Backend>(document.body, api)`). */
  boundaries?: string[];
  /** The root view's class, when index.html does not hold its element (an entry that appends it). */
  root?: string;
  /** Folders (absolute) that are apps. Two apps may each define an element with the same tag, since each is built with
   * the packages it uses and never with the other; any other pair of same-tag elements is BLD-3. */
  apps?: string[];
  /** HTML pages (globs under the root) that start an app: the scripts they load are entry modules, and the elements
   * their body holds are entries. */
  entries?: string[];
  /** The severity of each check of handlers and props (`EarkeepOptions.checks`). */
  checks?: Partial<Checks>;
}

/** A class or a constructing function that builds one thing the container can hand out. */
export interface ServiceInfo {
  /** A class: its token. A function: `file#name`. Also what the runtime's class and function markers carry. */
  key: string;
  name: string;
  kind: "class" | "fn";
  /** The module that defines it. */
  file: string;
  deps: DepSpec[];
  /** Every token it answers: itself (a class) or its return type (a function), and the interfaces of that class. */
  provides: string[];
  eager: boolean;
}

/** A service as one module exports it: what `import("<module>")` gives it under `exportName`. */
export interface Member {
  module: string;
  exportName: string;
  service: ServiceInfo;
}

export interface Declared {
  /** What `Provides` names, flattened to members, and the files of the services files among them. */
  members: Member[];
  files: string[];
  /** The tokens `Needs` lists. */
  needs: string[];
  /** Where the types the declaration names are declared, to write them into generated declarations. */
  provideRefs: Ref[];
  needRefs: Ref[];
  node: ts.Node;
}

export interface Ref {
  kind: "class" | "fn" | "module";
  file: string;
  name: string;
}

export interface ServicesAnalysis {
  services: Map<string, ServiceInfo>;
  /** A services file: everything it exports. */
  files: Map<string, Member[]>;
  /** The Needs each element must declare, with the first reason found for each (a chain, innermost first). */
  needs: Map<ComponentInfo, Map<string, string>>;
}

export interface ServicesContext {
  project: SymbolResolver;
  program: ts.Program;
  checker: ts.TypeChecker;
  analysis: Analysis;
  byNode: Map<ts.ClassDeclaration, ClassInfo>;
  deps(cls: ClassInfo): DepSpec[];
  implementsOf(cls: ClassInfo): string[];
  eager(cls: ClassInfo): boolean;
  errors: string[];
  rel(file: string): string;
}

/** What reading the services needs of the project: which files it holds and how a name resolves to a token. */
export interface SymbolResolver {
  readonly config: ProjectOptions;
  includes(file: string): boolean;
  tokenFor(file: string, name: string): string;
  frameworkName(id: ts.Node): string | null;
  resolveSymbol(node: ts.Node): ts.Symbol | undefined;
  typeSpec(node: ts.TypeNode | undefined): DepSpec;
  typeToken(type: ts.Type): string | null;
}

/**
 * What one view does with its ViewModel interface: the members it reads, writes and calls. The build checks that
 * the interface holds no more than that (VW-13), and tooling (a graph of views, services and the reactive properties
 * each one reads and writes) can draw from it. One entry per view element, in `Analysis.viewModelUse`.
 */
export interface ViewModelUse {
  /** The view element. */
  view: ComponentInfo;
  /** The ViewModel interface (or type) the view names as its first type argument. */
  viewModel: string;
  /** Every member of the interface, inherited ones included, with how it is declared. */
  members: Record<string, { kind: "property" | "method"; readonly: boolean }>;
  /** Properties and methods the view reads, or refers to without calling (`@click=${vm.save}`), sorted. */
  read: string[];
  /** Properties the view assigns (`vm.draft = …`, `vm.count++`), sorted. */
  written: string[];
  /** Methods the view calls (`vm.save()`), sorted. */
  called: string[];
  /**
   * Members that reach a function whose body cannot be read (a library's, say) as the parameter type it declares:
   * used, but whether they are read or written is unknown. Sorted.
   */
  passed: string[];
  /** Members no code of the view uses. Each is a build error. */
  unused: string[];
  /** Properties the view only reads that the interface does not declare `readonly`. Each is a build error. */
  mutableButOnlyRead: string[];
  /**
   * How the whole ViewModel got away from the view, when it did (a template binding, a field, a function with no
   * body and no narrower parameter type): nothing more can be said about what the view uses, so the build fails
   * with it and no member is reported `unused` or `mutableButOnlyRead`. `read`, `written` and `called` hold only
   * what was seen.
   */
  escaped?: string;
}
