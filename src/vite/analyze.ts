import ts from "typescript";
import { existsSync, readFileSync, globSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { filePath } from "./paths.ts";
import { analyzeServices, declareComponents, type Declared, type ServicesAnalysis, type ServicesContext } from "./services.ts";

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
  ownStartable: boolean;
  /** `static eager = true`: created and started when the overlay that provides it is ready. */
  ownEager: boolean;
}

export interface ComponentInfo {
  cls: ClassInfo;
  kind: "view" | "ui";
  tag: string;
  customTag: boolean;
  vmToken?: string;
  propsToken?: string;
  props: Record<string, PropKind>;
  containerFile?: string;
  templateTags: string[];
  /** The `@container<Provides, Needs>()` declaration, when the view has one (the overlay design). */
  declared?: Declared;
}

export interface ProviderInfo {
  name: string;
  token: string;
  deps: DepSpec[];
  layer: boolean;
  returnsClass?: string;
}

export interface ContainerInfo {
  file: string;
  providers: ProviderInfo[];
  layerFile?: string;
  linkedBy: ComponentInfo[];
  eager: string[];
}

export interface Analysis {
  classes: ClassInfo[];
  byFileAndName: Map<string, ClassInfo>;
  components: ComponentInfo[];
  componentsByClass: Map<ClassInfo, ComponentInfo>;
  recipes: Map<string, { cls: ClassInfo; deps: DepSpec[] }>;
  aliases: Map<string, string>;
  containers: Map<string, ContainerInfo>;
  root: ComponentInfo | null;
  stories: { file: string; order: string[] }[];
  errors: string[];
  /** Services files, declared containers and the Needs derived for every element. */
  services: ServicesAnalysis;
  /** A view model an ancestor provides at runtime (`external`), which no container builds. */
  isExternal(token: string): boolean;
}

export interface ProjectOptions {
  include: string;
  stories: string;
  tagPrefix: string;
  mode: string;
  /** View-model tokens an ancestor provides at runtime: by name, full token, or a token prefix ending in "*". */
  external?: string[];
  /** Tokens the app's entry supplies to the root view (`override(document.body, [value<Backend>(api)])`). */
  boundaries?: string[];
}

const FRAMEWORK = "@earkeep/framework";
const kebab = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
const posix = (p: string) => p.split(sep).join("/");
const isCandidateFile = (file: string) => !/\.(stories|test|spec)\.ts$/.test(file) && !/[\\/]testing[\\/]/.test(file);
const display = (token: string) => token.split("#").pop()!.split("/").pop()!;

export class Project {
  // Plain fields, not parameter properties: Vite loads this plugin with
  // Node's type stripping, which takes only erasable syntax.
  readonly root: string;
  readonly config: ProjectOptions;
  readonly srcBase: string;
  private files = new Set<string>();
  private extra = new Set<string>();
  private versions = new Map<string, number>();
  private projectVersion = 0;
  private service: ts.LanguageService;
  private options: ts.CompilerOptions;
  private cached: { program: ts.Program; analysis: Analysis } | null = null;

  constructor(root: string, config: ProjectOptions) {
    this.root = root;
    this.config = config;
    const staticPart = config.include.split(/[*{[?]/)[0].replace(/\/$/, "");
    this.srcBase = filePath(root, staticPart || ".");
    this.options = this.readCompilerOptions();
    this.scan();
    const host: ts.LanguageServiceHost = {
      getProjectVersion: () => String(this.projectVersion),
      getScriptFileNames: () => [...this.files, ...this.extra],
      getScriptVersion: (f) => String(this.versions.get(filePath(f)) ?? 0),
      getScriptSnapshot: (f) => (existsSync(f) ? ts.ScriptSnapshot.fromString(readFileSync(f, "utf8")) : undefined),
      getCurrentDirectory: () => root,
      getCompilationSettings: () => this.options,
      getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
      fileExists: ts.sys.fileExists,
      readFile: ts.sys.readFile,
      // Follows symlinks, as tsc does: a workspace package linked into node_modules is the source file it links
      // to, the same class as when the app scans it, not a copy known by its node_modules path.
      realpath: ts.sys.realpath,
      readDirectory: ts.sys.readDirectory,
      directoryExists: ts.sys.directoryExists,
      getDirectories: ts.sys.getDirectories,
    };
    this.service = ts.createLanguageService(host, ts.createDocumentRegistry());
  }

  private readCompilerOptions(): ts.CompilerOptions {
    const defaults: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      allowImportingTsExtensions: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
    };
    const path = ts.findConfigFile(this.root, ts.sys.fileExists, "tsconfig.json");
    if (!path || !posix(path).startsWith(posix(this.root))) return defaults;
    const parsed = ts.getParsedCommandLineOfConfigFile(path, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
    return { ...defaults, ...(parsed?.options ?? {}), noEmit: true };
  }

  scan() {
    this.files = new Set(
      globSync(this.config.include, { cwd: this.root })
        .map((f) => filePath(this.root, f))
        .filter((f) => !f.includes("/node_modules/") && f.endsWith(".ts") && !f.endsWith(".d.ts")),
    );
    this.cached = null;
    this.projectVersion++;
  }

  includes(file: string) {
    return this.files.has(filePath(file));
  }

  /** Make the type checker see a file outside `include` (tests that call value<T>()). */
  addFile(file: string) {
    const f = filePath(file);
    if (this.files.has(f) || this.extra.has(f)) return;
    this.extra.add(f);
    this.projectVersion++;
    this.cached = null;
  }

  changed(file: string) {
    const f = filePath(file);
    this.versions.set(f, (this.versions.get(f) ?? 0) + 1);
    this.projectVersion++;
    this.cached = null;
  }

  program(): ts.Program {
    return this.service.getProgram()!;
  }

  checker(): ts.TypeChecker {
    return this.program().getTypeChecker();
  }

  analysis(): Analysis {
    const program = this.program();
    if (this.cached?.program === program) return this.cached.analysis;
    const analysis = new Analyzer(this, program).run();
    this.cached = { program, analysis };
    return analysis;
  }

  fileKey(file: string): string {
    const f = posix(file);
    const nm = f.lastIndexOf("/node_modules/");
    if (nm >= 0) return `npm:${f.slice(nm + "/node_modules/".length).replace(/\.d\.ts$|\.ts$/, "")}`;
    if (/\/typescript\/lib\/lib\./.test(f)) return "global";
    let rel = posix(relative(this.srcBase, file));
    if (rel.startsWith("..")) rel = posix(relative(this.root, file));
    return rel.replace(/\.(d\.)?tsx?$/, "");
  }

  tokenFor(file: string, name: string): string {
    const key = this.fileKey(file);
    return key === "global" ? `global#${name}` : basename(key) === name ? key : `${key}#${name}`;
  }

  // Symbols and types.

  /** If `id` was imported from the framework, the name it was exported as. */
  frameworkName(id: ts.Node): string | null {
    const sym = this.checker().getSymbolAtLocation(id);
    for (const decl of sym?.declarations ?? []) {
      if (ts.isImportSpecifier(decl)) {
        const spec = decl.parent.parent.parent.moduleSpecifier;
        if (ts.isStringLiteral(spec) && spec.text.startsWith(FRAMEWORK)) return (decl.propertyName ?? decl.name).text;
      }
    }
    return null;
  }

  resolveSymbol(node: ts.Node): ts.Symbol | undefined {
    const checker = this.checker();
    let sym = checker.getSymbolAtLocation(node);
    if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    return sym;
  }

  symbolToken(sym: ts.Symbol | undefined): string | null {
    const decl = sym?.declarations?.[0];
    if (!decl || !sym) return null;
    if (ts.isInterfaceDeclaration(decl) || ts.isClassDeclaration(decl) || ts.isTypeAliasDeclaration(decl) || ts.isEnumDeclaration(decl)) {
      return this.tokenFor(decl.getSourceFile().fileName, sym.name);
    }
    return null;
  }

  typeSpec(node: ts.TypeNode | undefined): DepSpec {
    if (!node) return { kind: "unresolved", text: "an untyped parameter" };
    if (ts.isTypeReferenceNode(node)) {
      const id = ts.isQualifiedName(node.typeName) ? node.typeName.right : node.typeName;
      const fw = this.frameworkName(id);
      const arg = node.typeArguments?.[0];
      if (fw === "Props") {
        const inner = arg ? this.typeSpec(arg) : null;
        return { kind: "props", token: inner?.kind === "token" ? inner.token : undefined };
      }
      if (fw === "Lazy" || fw === "Factory" || fw === "Started") {
        const inner = this.typeSpec(arg);
        if (inner.kind !== "token") return { kind: "unresolved", text: node.getText() };
        return { kind: fw === "Lazy" ? "lazy" : fw === "Factory" ? "factory" : "started", token: inner.token };
      }
      const token = this.symbolToken(this.resolveSymbol(id));
      if (token) return { kind: "token", token };
    }
    return { kind: "unresolved", text: node.getText() };
  }

  typeToken(type: ts.Type): string | null {
    return this.symbolToken(type.aliasSymbol ?? type.getSymbol());
  }
}

class Analyzer {
  private checker: ts.TypeChecker;
  private classes: ClassInfo[] = [];
  private byNode = new Map<ts.ClassDeclaration, ClassInfo>();
  private errors: string[] = [];

  private project: Project;
  private program: ts.Program;

  constructor(project: Project, program: ts.Program) {
    this.project = project;
    this.program = program;
    this.checker = program.getTypeChecker();
  }

  private rel(file: string) {
    return posix(relative(this.project.root, file));
  }

  run(): Analysis {
    const sources = this.program.getSourceFiles().filter((s) => this.project.includes(s.fileName));
    for (const source of sources) this.collectClasses(source);
    for (const info of this.classes) this.linkBase(info);

    const components: ComponentInfo[] = [];
    const componentsByClass = new Map<ClassInfo, ComponentInfo>();
    for (const cls of this.classes) {
      const component = this.component(cls);
      if (component) {
        components.push(component);
        componentsByClass.set(cls, component);
      }
    }

    const recipes = new Map<string, { cls: ClassInfo; deps: DepSpec[] }>();
    const candidates = new Map<string, ClassInfo[]>();
    for (const cls of this.classes) {
      if (componentsByClass.has(cls) || this.isComponentClass(cls) || cls.extendsOther || !cls.candidate) continue;
      if (!cls.exported || cls.abstract) continue;
      recipes.set(cls.token, { cls, deps: this.deps(cls) });
      for (const iface of this.implementsOf(cls)) candidates.set(iface, [...(candidates.get(iface) ?? []), cls]);
    }
    const aliases = new Map<string, string>();
    for (const [iface, list] of candidates) if (list.length === 1) aliases.set(iface, list[0].token);

    const containers = new Map<string, ContainerInfo>();
    for (const component of components) {
      if (!component.containerFile) continue;
      let info = containers.get(component.containerFile);
      if (!info) {
        info = this.container(component.containerFile);
        containers.set(component.containerFile, info);
      }
      info.linkedBy.push(component);
    }

    // What the decorated views declare, before the root is looked at (a declared root needs no static container).
    const services: ServicesContext = {
      project: this.project,
      program: this.program,
      checker: this.checker,
      analysis: undefined as never,
      byNode: this.byNode,
      deps: (cls) => this.deps(cls),
      implementsOf: (cls) => this.implementsOf(cls),
      eager: (cls) => this.eagerClass(cls),
      errors: this.errors,
      rel: (file) => this.rel(file),
    };
    const catalog = declareComponents(services, components);
    const root = this.rootComponent(components);
    const stories = sources
      .filter((s) => /\.stories\.ts$/.test(s.fileName))
      .map((s) => ({ file: filePath(s.fileName), order: this.exportOrder(s) }));

    const analysis: Analysis = {
      classes: this.classes,
      byFileAndName: new Map(this.classes.map((c) => [`${c.file}#${c.name}`, c])),
      components,
      componentsByClass,
      recipes,
      aliases,
      containers,
      root,
      stories,
      errors: this.errors,
      services: undefined as never,
      isExternal: (token) => this.isExternal(token),
    };
    services.analysis = analysis;
    analysis.services = analyzeServices(services, catalog);
    this.check(analysis, candidates);
    for (const info of containers.values()) info.eager = this.eager(analysis, info);
    return analysis;
  }

  private collectClasses(source: ts.SourceFile) {
    const visit = (node: ts.Node) => {
      if (ts.isClassDeclaration(node) && node.name) {
        const mods = ts.getModifiers(node) ?? [];
        const info: ClassInfo = {
          name: node.name.text,
          file: filePath(source.fileName),
          token: this.project.tokenFor(source.fileName, node.name.text),
          node,
          exported: mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) && node.parent === source,
          abstract: mods.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword),
          candidate: isCandidateFile(source.fileName),
          extendsOther: false,
          ownImplements: [],
          ownDeps: null,
          ownStartable: false,
          ownEager: false,
        };
        for (const clause of node.heritageClauses ?? []) {
          if (clause.token !== ts.SyntaxKind.ImplementsKeyword) continue;
          for (const t of clause.types) {
            // OnStart, OnStop and Snapshot say how a model is run, not what it is: nothing is injected by them.
            if (this.project.frameworkName(t.expression)) continue;
            const token = this.project.symbolToken(this.project.resolveSymbol(t.expression));
            if (token) info.ownImplements.push(token);
          }
        }
        const ctor = node.members.find((m): m is ts.ConstructorDeclaration => ts.isConstructorDeclaration(m) && !!m.body);
        if (ctor) info.ownDeps = ctor.parameters.map((p) => this.project.typeSpec(p.type));
        info.ownStartable = node.members.some((m) => ts.isMethodDeclaration(m) && m.name.getText() === "start");
        info.ownEager = node.members.some(
          (m) =>
            ts.isPropertyDeclaration(m) &&
            m.name.getText() === "eager" &&
            m.initializer?.kind === ts.SyntaxKind.TrueKeyword &&
            !!ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword),
        );
        this.classes.push(info);
        this.byNode.set(node, info);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  private linkBase(info: ClassInfo) {
    const ext = info.node.heritageClauses?.find((c) => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    if (!ext) return;
    const fw = this.project.frameworkName(ext.expression);
    if (fw === "ViewElement" || fw === "UIElement") {
      info.frameworkBase = { kind: fw === "ViewElement" ? "view" : "ui", typeArgs: ext.typeArguments ?? [] };
      return;
    }
    const sym = this.project.resolveSymbol(ext.expression);
    const decl = sym?.declarations?.find(ts.isClassDeclaration);
    const base = decl && this.byNode.get(decl);
    if (base) info.base = base;
    else info.extendsOther = true;
  }

  private frameworkBase(cls: ClassInfo): ClassInfo["frameworkBase"] {
    for (let c: ClassInfo | undefined = cls; c; c = c.base) if (c.frameworkBase) return c.frameworkBase;
    return undefined;
  }

  private isComponentClass(cls: ClassInfo) {
    return !!this.frameworkBase(cls);
  }

  private deps(cls: ClassInfo): DepSpec[] {
    for (let c: ClassInfo | undefined = cls; c; c = c.base) if (c.ownDeps) return c.ownDeps;
    return [];
  }

  private implementsOf(cls: ClassInfo): string[] {
    const out: string[] = [];
    for (let c: ClassInfo | undefined = cls; c; c = c.base) out.push(...c.ownImplements);
    return out;
  }

  eagerClass(cls: ClassInfo): boolean {
    for (let c: ClassInfo | undefined = cls; c; c = c.base) if (c.ownEager) return true;
    return false;
  }

  startable(cls: ClassInfo): boolean {
    for (let c: ClassInfo | undefined = cls; c; c = c.base) if (c.ownStartable) return true;
    return false;
  }

  private component(cls: ClassInfo): ComponentInfo | null {
    const fb = this.frameworkBase(cls);
    // An abstract class is a base for elements, not an element: it gets no tag and is not defined.
    if (!fb || cls.abstract) return null;
    const node = cls.node;
    const tagMember = node.members.find(
      (m): m is ts.PropertyDeclaration =>
        ts.isPropertyDeclaration(m) && m.name.getText() === "tag" && !!m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword),
    );
    const customTag = tagMember?.initializer && ts.isStringLiteralLike(tagMember.initializer) ? tagMember.initializer.text : null;
    // TodoListView and TagChipElement name <x-todo-list> and <x-tag-chip>: the suffix says what the class is, not what it draws.
    const tag = customTag ?? `${this.project.config.tagPrefix}-${kebab(cls.name.replace(/(?<=.)(?:View|Element)$/, ""))}`;
    if (fb.kind === "view" && !customTag && !kebab(cls.name).includes("-")) {
      this.errors.push(
        `View element ${cls.name} (${this.rel(cls.file)}) has a one word name. A view element stands for a feature: name it after one, such as ${cls.name}Panel, or set static tag.`,
      );
    }
    const vmNode = fb.kind === "view" ? fb.typeArgs[0] : undefined;
    const propsNode = fb.kind === "view" ? fb.typeArgs[1] : fb.typeArgs[0];
    const vm = vmNode ? this.project.typeSpec(vmNode) : null;
    if (fb.kind === "view" && vm?.kind !== "token") {
      this.errors.push(
        `View element ${cls.name} (${this.rel(cls.file)}) must name its ViewModel interface as the first type argument of ViewElement.`,
      );
    }
    const propsSpec = propsNode ? this.project.typeSpec(propsNode) : null;

    let containerFile: string | undefined;
    const containerMember = node.members.find(
      (m): m is ts.PropertyDeclaration =>
        ts.isPropertyDeclaration(m) &&
        m.name.getText() === "container" &&
        !!m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword),
    );
    if (containerMember?.initializer && ts.isIdentifier(containerMember.initializer)) {
      const sym = this.checker.getSymbolAtLocation(containerMember.initializer);
      const ns = sym?.declarations?.find(ts.isNamespaceImport);
      const spec = ns?.parent.parent.moduleSpecifier;
      if (spec && ts.isStringLiteral(spec)) {
        const resolved = ts.resolveModuleName(spec.text, cls.file, this.program.getCompilerOptions(), ts.sys).resolvedModule;
        containerFile = filePath(
          resolved?.resolvedFileName ?? join(dirname(cls.file), spec.text.endsWith(".ts") ? spec.text : `${spec.text}.ts`),
        );
      } else {
        this.errors.push(
          `${cls.name}: static container must be a module imported with \`import * as container from "./${cls.name}.container"\`.`,
        );
      }
    }

    // A decorated view says what it needs, exactly: only the tags of its own class count, not the file's.
    const text = ts.getDecorators(node)?.length ? node.getText() : cls.node.getSourceFile().text;
    const templateTags = [...new Set([...text.matchAll(/<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g)].map((m) => m[1]))];

    return {
      cls,
      kind: fb.kind,
      tag,
      customTag: !!customTag,
      vmToken: vm?.kind === "token" ? vm.token : undefined,
      propsToken: propsSpec?.kind === "token" ? propsSpec.token : undefined,
      props: propsNode ? this.propKinds(propsNode) : {},
      containerFile,
      templateTags,
    };
  }

  private propKinds(node: ts.TypeNode): Record<string, PropKind> {
    const type = this.checker.getTypeFromTypeNode(node);
    const out: Record<string, PropKind> = {};
    for (const prop of type.getProperties()) {
      const t = this.checker.getNonNullableType(this.checker.getTypeOfSymbolAtLocation(prop, node));
      out[prop.name] = this.kindOf(t);
    }
    return out;
  }

  private kindOf(t: ts.Type): PropKind {
    const F = ts.TypeFlags;
    const all = (pred: (x: ts.Type) => boolean) => (t.isUnion() ? t.types.every(pred) : pred(t));
    if (all((x) => !!(x.flags & F.StringLike))) return "string";
    if (all((x) => !!(x.flags & F.NumberLike))) return "number";
    if (all((x) => !!(x.flags & F.BooleanLike))) return "boolean";
    return "other";
  }

  private container(file: string): ContainerInfo {
    const info: ContainerInfo = { file, providers: [], linkedBy: [], eager: [] };
    info.providers.push(...this.providersOf(file, false));
    const layer = file.replace(/\.container\.ts$/, `.${this.project.config.mode}.container.ts`);
    if (layer !== file && existsSync(layer)) {
      info.layerFile = layer;
      const layered = this.providersOf(layer, true);
      const tokens = new Set(layered.map((p) => p.token));
      info.providers = [...info.providers.filter((p) => !tokens.has(p.token)), ...layered];
    }
    return info;
  }

  private providersOf(file: string, layer: boolean): ProviderInfo[] {
    const source = this.program.getSourceFile(file);
    if (!source) {
      this.errors.push(`Container module ${this.rel(file)} is not in the scanned sources (include).`);
      return [];
    }
    const moduleSym = this.checker.getSymbolAtLocation(source);
    const out: ProviderInfo[] = [];
    for (let sym of moduleSym ? this.checker.getExportsOfModule(moduleSym) : []) {
      const name = sym.name;
      if (sym.flags & ts.SymbolFlags.Alias) sym = this.checker.getAliasedSymbol(sym);
      const decl = sym.declarations?.[0];
      let fn: ts.SignatureDeclaration | undefined;
      if (decl && ts.isFunctionDeclaration(decl)) fn = decl;
      else if (
        decl &&
        ts.isVariableDeclaration(decl) &&
        decl.initializer &&
        (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
      )
        fn = decl.initializer;
      if (!fn) continue;
      let token: string | null = null;
      if (fn.type) {
        const spec = this.project.typeSpec(fn.type);
        token = spec.kind === "token" ? spec.token : null;
      } else {
        // A function's declaration always has its signature.
        token = this.project.typeToken(this.checker.getReturnTypeOfSignature(this.checker.getSignatureFromDeclaration(fn)!));
      }
      if (!token) {
        this.errors.push(`Provider ${name} in ${this.rel(file)} must return a named interface or class, so it can be bound.`);
        continue;
      }
      out.push({ name, token, deps: fn.parameters.map((p) => this.project.typeSpec(p.type)), layer });
    }
    const seen = new Map<string, string[]>();
    for (const p of out) seen.set(p.token, [...(seen.get(p.token) ?? []), p.name]);
    for (const [token, names] of seen) {
      if (names.length > 1)
        this.errors.push(`Two providers for ${display(token)} in ${this.rel(file)}: ${names.join(", ")}. Keep one of them.`);
    }
    return out;
  }

  private exportOrder(source: ts.SourceFile): string[] {
    const names: string[] = [];
    for (const st of source.statements) {
      if (ts.isVariableStatement(st) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.push(d.name.text);
      }
    }
    return names;
  }

  private rootComponent(components: ComponentInfo[]): ComponentInfo | null {
    const html = join(this.project.root, "index.html");
    if (!existsSync(html)) return null;
    const text = readFileSync(html, "utf8");
    const body = text.slice(text.search(/<body[\s>]/i) >= 0 ? text.search(/<body[\s>]/i) : 0);
    for (const m of body.matchAll(/<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g)) {
      const component = components.find((c) => c.tag === m[1]);
      if (!component) continue;
      if (!component.containerFile && !component.declared) {
        this.errors.push(
          `<${component.tag}> is the root element in index.html, so it must link a container: add \`static container = container\` to ${component.cls.name}.`,
        );
      }
      return component;
    }
    return null;
  }

  // Build errors.

  private check(a: Analysis, candidates: Map<string, ClassInfo[]>) {
    const providers = new Map<string, ProviderInfo[]>();
    for (const c of a.containers.values()) for (const p of c.providers) providers.set(p.token, [...(providers.get(p.token) ?? []), p]);

    // Tag collisions.
    const tags = new Map<string, ComponentInfo[]>();
    for (const c of a.components) tags.set(c.tag, [...(tags.get(c.tag) ?? []), c]);
    for (const [tag, list] of tags) {
      if (list.length > 1) {
        this.errors.push(
          `Two elements are named <${tag}>: ${list.map((c) => `${c.cls.name} in ${this.rel(c.cls.file)}`).join(" and ")}. Set static tag on one of them.`,
        );
      }
    }
    for (const c of a.components) {
      if (!c.cls.exported) this.errors.push(`${c.cls.name} (${this.rel(c.cls.file)}) must be exported, so the element can be defined.`);
    }

    // UI element imports.
    const vmTokens = new Set(a.components.map((c) => c.vmToken).filter(Boolean));
    for (const c of a.components) {
      if (c.kind !== "ui") continue;
      const source = c.cls.node.getSourceFile();
      for (const st of source.statements) {
        if (!ts.isImportDeclaration(st) || st.importClause?.isTypeOnly) continue;
        const spec = (st.moduleSpecifier as ts.StringLiteral).text;
        const named = st.importClause?.namedBindings;
        const elements = named && ts.isNamedImports(named) ? named.elements.filter((e) => !e.isTypeOnly) : [];
        const ids = [...elements.map((e) => e.name), ...(st.importClause?.name ? [st.importClause.name] : [])];
        for (const id of ids) {
          if (spec.startsWith(FRAMEWORK)) {
            const name = (elements.find((e) => e.name === id)?.propertyName ?? id).text;
            if (name === "watch" || name === "effect") {
              this.errors.push(
                `UI element ${c.cls.name} (${this.rel(c.cls.file)}) imports ${name} from ${FRAMEWORK}. UI elements render only their props and may not use the reactivity API.`,
              );
            }
            continue;
          }
          const token = this.project.symbolToken(this.project.resolveSymbol(id));
          if (token && (a.recipes.has(token) || vmTokens.has(token))) {
            this.errors.push(
              `UI element ${c.cls.name} (${this.rel(c.cls.file)}) imports ${id.text}. UI elements render only their props and may not use models or ViewModels.`,
            );
          }
        }
      }
    }

    // Props of providers.
    for (const container of a.containers.values()) {
      for (const p of container.providers) {
        for (const d of p.deps) {
          if (d.kind !== "props" || !d.token) continue;
          if (!container.linkedBy.some((c) => c.propsToken === d.token)) {
            this.errors.push(
              `Provider ${p.name} in ${this.rel(container.file)} takes Props<${display(d.token)}>, but the elements that link it (${container.linkedBy.map((c) => c.cls.name).join(", ")}) have other props.`,
            );
          }
        }
      }
    }

    // Resolution, from what components need.
    const visited = new Set<string>();
    const reported = new Set<string>();
    const report = (key: string, message: string) => {
      if (!reported.has(key)) {
        reported.add(key);
        this.errors.push(message);
      }
    };
    const visit = (token: string, by: string) => {
      if (visited.has(token)) return;
      visited.add(token);
      const provided = providers.get(token);
      if (provided) {
        for (const p of provided) for (const d of p.deps) visitDep(d, `provider ${p.name}`);
        return;
      }
      const recipe = a.recipes.get(token);
      if (recipe) {
        for (const d of recipe.deps) visitDep(d, recipe.cls.name);
        return;
      }
      const list = candidates.get(token) ?? [];
      if (list.length === 1) return visit(list[0].token, by);
      if (list.length > 1) {
        report(
          token,
          `${display(token)} has ${list.length} implementations and no provider chooses one: ${list.map((c) => `${c.name} (${this.rel(c.file)})`).join(", ")}. Add a provider such as \`export const choose = (impl: ${list[0].name}): ${display(token)} => impl;\` to a container module.`,
        );
        return;
      }
      report(
        token,
        `${display(token)} (${token}) has no implementation. It is needed by ${by}. Add a class that implements it, or a provider in a container module.`,
      );
    };
    const visitDep = (d: DepSpec, by: string) => {
      if (d.kind === "unresolved") {
        report(
          `${by}:${d.text}`,
          `${by}: cannot inject a constructor parameter of type ${d.text}. Add a provider for it, or take it through Props, Lazy or Factory.`,
        );
        return;
      }
      if (d.kind === "props") return;
      visit(d.token, by);
    };
    const external = a.isExternal;
    for (const c of a.components) if (c.vmToken && !c.declared && !external(c.vmToken)) visit(c.vmToken, `<${c.tag}>`);
    for (const container of a.containers.values())
      for (const p of container.providers) for (const d of p.deps) visitDep(d, `provider ${p.name}`);

    // Cycles, ignoring Lazy and Factory edges.
    const edges = (token: string): string[] => {
      const provided = providers.get(token);
      if (provided) return provided.flatMap((p) => p.deps.filter((d) => d.kind === "token").map((d) => (d as { token: string }).token));
      const recipe = a.recipes.get(token) ?? a.recipes.get(a.aliases.get(token) ?? "");
      if (!recipe) return [];
      return recipe.deps.filter((d) => d.kind === "token").map((d) => (d as { token: string }).token);
    };
    const state = new Map<string, 1 | 2>();
    const stack: string[] = [];
    const dfs = (token: string): boolean => {
      const s = state.get(token);
      if (s === 2) return false;
      if (s === 1) {
        const chain = [...stack.slice(stack.indexOf(token)), token].map(display);
        report(
          `cycle:${chain.join()}`,
          `Dependency cycle: ${chain.join(" → ")}. Inject Lazy<${chain[1]}> in ${chain[0]} (or Lazy on another step) to break it.`,
        );
        return true;
      }
      state.set(token, 1);
      stack.push(token);
      for (const next of edges(token)) if (dfs(next)) break;
      stack.pop();
      state.set(token, 2);
      return false;
    };
    for (const token of visited) dfs(token);
  }

  /** By name, by full token, or by a prefix of the token ending in "*". */
  private isExternal(token: string): boolean {
    return (this.project.config.external ?? []).some((e) =>
      e.endsWith("*") ? token.startsWith(e.slice(0, -1)) : e === token || e === display(token),
    );
  }

  /** Startable classes reachable from the elements that link a container, which it may build eagerly. */
  private eager(a: Analysis, container: ContainerInfo): string[] {
    const providers = new Map<string, ProviderInfo[]>();
    for (const c of a.containers.values()) for (const p of c.providers) providers.set(p.token, [...(providers.get(p.token) ?? []), p]);
    const byTag = new Map(a.components.map((c) => [c.tag, c]));
    const seenComponents = new Set<ComponentInfo>();
    const queue = [...container.linkedBy];
    const tokens = new Set<string>();
    while (queue.length) {
      const c = queue.shift()!;
      if (seenComponents.has(c)) continue;
      seenComponents.add(c);
      if (c.vmToken) tokens.add(c.vmToken);
      for (const tag of c.templateTags) {
        const child = byTag.get(tag);
        if (child) queue.push(child);
      }
    }
    for (const p of container.providers) for (const d of p.deps) if ("token" in d && d.token) tokens.add(d.token);
    const reachable = new Set<string>();
    const visit = (token: string) => {
      if (reachable.has(token)) return;
      reachable.add(token);
      for (const p of providers.get(token) ?? []) for (const d of p.deps) if (d.kind === "token") visit(d.token);
      const recipe = a.recipes.get(a.aliases.get(token) ?? token);
      if (recipe && !providers.has(token)) {
        reachable.add(recipe.cls.token);
        for (const d of recipe.deps) if (d.kind === "token") visit(d.token);
      }
    };
    tokens.forEach(visit);
    const out: string[] = [];
    for (const token of reachable) {
      const recipe = a.recipes.get(token);
      if (recipe && this.startable(recipe.cls) && !recipe.deps.some((d) => d.kind === "props")) out.push(token);
      else if (providers.has(token)) {
        const cls = a.recipes.get(token)?.cls;
        if (cls && this.startable(cls)) out.push(token);
      }
    }
    return [...new Set(out)];
  }
}
