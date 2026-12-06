/** The overlay design's static side: services, services files, the `@container<Provides, Needs>()` declarations,
 * the Needs each element must declare (derived from the graph) and the build errors when they do not match. */
import ts from "typescript";
import { dirname, join } from "node:path";
import { filePath } from "./paths.ts";
import type { Analysis, ClassInfo, ComponentInfo, DepSpec, Project } from "./analyze.ts";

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
  project: Project;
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

const display = (token: string) => token.split("#").pop()!.split("/").pop()!;

/** The `@container<P, N>()` decorator of a class. */
export function decoratorOf(project: Project, node: ts.ClassDeclaration): ts.Decorator | undefined {
  return ts.getDecorators(node)?.find((d) => {
    const call = d.expression;
    return ts.isCallExpression(call) && ts.isIdentifier(call.expression) && project.frameworkName(call.expression) === "container";
  });
}

class Catalog {
  readonly services = new Map<string, ServiceInfo>();
  readonly files = new Map<string, Member[]>();
  private ctx: ServicesContext;
  private classes = new Map<string, ClassInfo>();

  constructor(ctx: ServicesContext) {
    this.ctx = ctx;
    for (const c of ctx.byNode.values()) this.classes.set(c.token, c);
  }

  private fail(message: string) {
    this.ctx.errors.push(message);
  }

  classService(cls: ClassInfo): ServiceInfo {
    let s = this.services.get(cls.token);
    if (!s) {
      s = {
        key: cls.token,
        name: cls.name,
        kind: "class",
        file: cls.file,
        deps: this.ctx.deps(cls),
        provides: [cls.token, ...this.ctx.implementsOf(cls)],
        eager: this.ctx.eager(cls),
      };
      this.services.set(cls.token, s);
    }
    return s;
  }

  /** A constructing function: an arrow function or function declaration `sym` stands for. */
  fnService(sym: ts.Symbol, where: string): ServiceInfo | null {
    const { project, checker } = this.ctx;
    const decl = sym.declarations?.[0];
    const file = filePath(decl!.getSourceFile().fileName);
    let fn: ts.SignatureDeclaration | undefined;
    if (decl && ts.isFunctionDeclaration(decl)) fn = decl;
    else if (
      decl &&
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
    )
      fn = decl.initializer;
    if (!fn) {
      this.fail(`${sym.name} (${where}) is neither a class in the scanned sources nor a constructing function, so it is no service.`);
      return null;
    }
    const key = project.tokenFor(file, sym.name);
    const known = this.services.get(key);
    if (known) return known;
    const ret = fn.type
      ? project.typeSpec(fn.type)
      : {
          kind: "token" as const,
          token: project.typeToken(checker.getReturnTypeOfSignature(checker.getSignatureFromDeclaration(fn)!)) ?? "",
        };
    if (ret.kind !== "token" || !ret.token) {
      this.fail(`${sym.name} in ${this.ctx.rel(file)} (${where}) must return a named interface or class, so it can be provided.`);
      return null;
    }
    const made = this.classes.get(ret.token);
    const s: ServiceInfo = {
      key,
      name: sym.name,
      kind: "fn",
      file,
      deps: fn.parameters.map((p) => project.typeSpec(p.type)),
      provides: [ret.token, ...(made ? this.ctx.implementsOf(made) : [])],
      eager: false,
    };
    this.services.set(key, s);
    return s;
  }

  /** Everything a services file exports, in the order it exports it. */
  servicesFile(file: string): Member[] {
    const f = filePath(file);
    const have = this.files.get(f);
    if (have) return have;
    const members: Member[] = [];
    this.files.set(f, members);
    const { program, checker } = this.ctx;
    const source = program.getSourceFile(f);
    if (!source) {
      this.fail(`Services file ${this.ctx.rel(f)} is not in the scanned sources (include).`);
      return members;
    }
    const moduleSym = checker.getSymbolAtLocation(source);
    for (const exported of moduleSym ? checker.getExportsOfModule(moduleSym) : []) {
      const resolved = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      const decl = resolved.declarations?.[0];
      // Types may be exported beside the services.
      if (decl && (ts.isTypeAliasDeclaration(decl) || ts.isInterfaceDeclaration(decl))) continue;
      const cls = decl && ts.isClassDeclaration(decl) ? this.ctx.byNode.get(decl) : undefined;
      const service = cls ? this.classService(cls) : this.fnService(resolved, `exported by ${this.ctx.rel(f)}`);
      if (!service) continue;
      members.push({ module: f, exportName: exported.name, service });
    }
    return members;
  }

  /** One entry of `Provides`. */
  provided(node: ts.TypeNode, by: ComponentInfo): { members: Member[]; file?: string; ref?: Ref } {
    const { project, checker, program } = this.ctx;
    const label = `${by.cls.name} (${this.ctx.rel(by.cls.file)})`;
    if (ts.isTypeReferenceNode(node) || ts.isTypeQueryNode(node)) {
      const name = ts.isTypeReferenceNode(node) ? node.typeName : node.exprName;
      const sym = project.resolveSymbol(ts.isQualifiedName(name) ? name.right : name);
      const decl = sym?.declarations?.[0];
      // A class by its instance type or by `typeof`: tsc checks the second, and either names the same service.
      const cls = decl && ts.isClassDeclaration(decl) ? this.ctx.byNode.get(decl) : undefined;
      if (cls?.exported && !cls.abstract)
        return {
          members: [{ module: cls.file, exportName: cls.name, service: this.classService(cls) }],
          ref: { kind: "class", file: cls.file, name: cls.name },
        };
      if (ts.isTypeQueryNode(node)) {
        const service = this.fnService(sym!, `provided by ${by.cls.name}`);
        if (service)
          return {
            members: [{ module: service.file, exportName: sym!.name, service }],
            ref: { kind: "fn", file: service.file, name: sym!.name },
          };
      } else {
        this.fail(
          `${label}: Provides names ${node.getText()}, which is not an exported class. Provide a class, \`typeof\` a constructing function, or a services file.`,
        );
      }
    } else if (
      ts.isImportTypeNode(node) &&
      node.isTypeOf &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      const spec = node.argument.literal.text;
      const resolved = ts.resolveModuleName(spec, by.cls.file, program.getCompilerOptions(), ts.sys).resolvedModule;
      const file = filePath(resolved?.resolvedFileName ?? join(dirname(by.cls.file), spec));
      return { members: this.servicesFile(file), file, ref: { kind: "module", file, name: "" } };
    } else {
      this.fail(
        `${label}: Provides takes classes, \`typeof\` a function or \`typeof import("./x.services.ts")\`; ${node.getText()} is none of them.`,
      );
    }
    return { members: [] };
  }

  /** Each decorated view's declaration. */
  declare(components: ComponentInfo[]) {
    const { project } = this.ctx;
    for (const c of components) {
      const decorator = decoratorOf(project, c.cls.node);
      if (!decorator) continue;
      const call = decorator.expression as ts.CallExpression;
      const [provides, needs] = call.typeArguments ?? [];
      if (!provides || !needs || !ts.isTupleTypeNode(provides) || !ts.isTupleTypeNode(needs)) {
        this.fail(
          `${c.cls.name} (${this.ctx.rel(c.cls.file)}): @container needs two tuple type arguments: @container<[Provides], [Needs]>().`,
        );
        continue;
      }
      const members: Member[] = [];
      const files: string[] = [];
      const provideRefs: Ref[] = [];
      for (const entry of provides.elements) {
        const got = this.provided(entry, c);
        members.push(...got.members);
        if (got.file) files.push(got.file);
        if (got.ref) provideRefs.push(got.ref);
      }
      const tokens: string[] = [];
      const needRefs: Ref[] = [];
      for (const entry of needs.elements) {
        const spec = project.typeSpec(entry);
        if (spec.kind !== "token") {
          this.fail(`${c.cls.name} (${this.ctx.rel(c.cls.file)}): Needs lists ${entry.getText()}, which is not a class or an interface.`);
          continue;
        }
        tokens.push(spec.token);
        const id = (entry as ts.TypeReferenceNode).typeName;
        const sym = project.resolveSymbol(ts.isQualifiedName(id) ? id.right : id)!;
        needRefs.push({ kind: "class", file: filePath(sym.declarations![0].getSourceFile().fileName), name: sym.name });
      }
      c.declared = { members, files, needs: tokens, provideRefs, needRefs, node: call };
    }
  }
}

export function declareComponents(ctx: ServicesContext, components: ComponentInfo[]): Catalog {
  const catalog = new Catalog(ctx);
  catalog.declare(components);
  return catalog;
}

const depTokens = (deps: DepSpec[]) => deps.flatMap((d) => (d.kind === "props" || d.kind === "unresolved" ? [] : [d.token]));

/** What each element must list in Needs: its view model and what its provided services take (unless Provides
 * makes it), and what the elements in its template need (unless Provides makes that). The reason is a chain,
 * innermost first. With `all`, an element without a declaration counts as one that provides nothing: the
 * Needs it would have to declare. */
export function deriveNeeds(a: Analysis, all: boolean) {
  const byTag = new Map(a.components.map((c) => [c.tag, c]));
  const needs = new Map<ComponentInfo, Map<string, string>>();
  /** What each element asks for in all, before its Provides takes its part: for the two-services check. */
  const gross = new Map<ComponentInfo, Map<string, string>>();
  const compute = (c: ComponentInfo): Map<string, string> => {
    const have = needs.get(c);
    if (have) return have;
    const out = new Map<string, string>();
    // Set before the children are asked: a view that renders itself, through others, finds this one half done.
    needs.set(c, out);
    const everything = new Map<string, string>();
    const add = (token: string, why: string) => {
      if (!everything.has(token)) everything.set(token, why);
    };
    // An external view model is answered by an ancestor as the page runs: the view still lists it (tsc asks for
    // its own view model), but it does not climb, since no provider on the path could ever build it.
    if ((c.declared || all) && c.vmToken && (c.declared || !a.isExternal(c.vmToken))) add(c.vmToken, "its view model");
    for (const m of c.declared?.members ?? []) for (const t of depTokens(m.service.deps)) add(t, `${m.service.name} needs it`);
    for (const tag of c.templateTags) {
      const child = byTag.get(tag);
      if (!child || child === c) continue;
      for (const [t, why] of compute(child)) if (!a.isExternal(t)) add(t, `${why} < ${tag}`);
    }
    gross.set(c, everything);
    const provided = new Set(c.declared?.members.flatMap((m) => m.service.provides));
    for (const [t, why] of everything) if (!provided.has(t)) out.set(t, why);
    return out;
  };
  for (const c of a.components) compute(c);
  return { needs, gross };
}

/** After the analysis is whole: derive Needs, compare them with the declarations, check the paths. */
export function analyzeServices(ctx: ServicesContext, catalog: Catalog): ServicesAnalysis {
  const { analysis: a, errors } = ctx;
  // Every services file of the project is read, provided by a view or not; and every exported class is a service a
  // test may name.
  for (const source of ctx.program.getSourceFiles()) {
    const name = source.fileName;
    if (/\.services\.ts$/.test(name) && !/\.test\.services\.ts$/.test(name) && ctx.project.includes(name)) catalog.servicesFile(name);
  }
  for (const r of a.recipes.values()) catalog.classService(r.cls);
  const { needs, gross } = deriveNeeds(a, false);
  const providedOf = (c: ComponentInfo) => new Set(c.declared?.members.flatMap((m) => m.service.provides));

  const owner = (c: ComponentInfo) => `${c.cls.name} (${ctx.rel(c.cls.file)})`;

  // A service parameter nothing can inject.
  const unresolved = new Set<string>();
  for (const c of a.components)
    for (const m of c.declared?.members ?? [])
      for (const d of m.service.deps) {
        if (d.kind !== "unresolved" || unresolved.has(`${m.service.key}:${d.text}`)) continue;
        unresolved.add(`${m.service.key}:${d.text}`);
        errors.push(
          `${m.service.name}: cannot inject a parameter of type ${d.text}. Take it through Props, Lazy, Factory or Started, or provide a function that makes it.`,
        );
      }

  // A view builds its view model from what it declares, unless an ancestor hands it over as the page runs.
  for (const c of a.components) {
    if (c.kind === "view" && !c.declared && c.vmToken && !a.isExternal(c.vmToken))
      errors.push(
        `${owner(c)}: no @container declaration, and nothing else builds ${display(c.vmToken)}. Add @container<[Provides], [Needs]>() to the view.`,
      );
  }

  for (const c of a.components) {
    const d = c.declared;
    if (!d) continue;
    const derived = needs.get(c)!;
    const declared = new Set(d.needs);
    const lines: string[] = [];
    for (const [t, why] of derived) if (!declared.has(t)) lines.push(`  missing: ${display(t)} (${why})`);
    for (const t of d.needs)
      if (!derived.has(t)) lines.push(`  unused: ${display(t)} (nothing in ${c.cls.name} or what it renders needs it)`);
    if (lines.length) errors.push(`${owner(c)}: Needs does not match what the view needs\n${lines.join("\n")}`);

    // Two provided services that fit one need.
    const fits = new Map<string, Set<string>>();
    for (const m of d.members) for (const t of m.service.provides) fits.set(t, new Set([...(fits.get(t) ?? []), m.service.name]));
    for (const [t, names] of fits) {
      if (names.size > 1 && gross.get(c)!.has(t))
        errors.push(`${owner(c)}: ${display(t)} is provided twice, by ${[...names].join(" and ")}. Provide one of them.`);
    }
  }

  // A service in two services files that do not nest.
  const holders = new Map<string, string[]>();
  for (const [file, members] of catalog.files)
    for (const m of members) holders.set(m.service.key, [...(holders.get(m.service.key) ?? []), file]);
  const reported = new Set<string>();
  for (const [key, list] of holders) {
    const nested = (x: string, y: string) => catalog.files.get(y)!.every((m) => catalog.files.get(x)!.some((n) => n.service === m.service));
    // Files may share a service through one file they all `export *`: that file is its home.
    const home = list.some((h) => list.every((x) => nested(x, h)));
    const apart = !home && list.some((x) => list.some((y) => x !== y && !nested(x, y) && !nested(y, x)));
    const id = [...list].sort().join();
    if (apart && !reported.has(id)) {
      reported.add(id);
      errors.push(
        `${display(key)} is in two services files that are not nested: ${list.map((f) => ctx.rel(f)).join(" and ")}. Keep it in one, and \`export *\` that one from the other.`,
      );
    }
  }

  // The root's Needs are the app's boundaries: what its entry supplies. Anything else nothing on the path provides.
  const root = a.root;
  if (root?.declared) {
    const boundaries = ctx.project.config.boundaries ?? [];
    const allowed = (t: string) => boundaries.some((b) => (b.endsWith("*") ? t.startsWith(b.slice(0, -1)) : b === t || b === display(t)));
    for (const [t, why] of needs.get(root)!) {
      if (allowed(t) || a.isExternal(t)) continue;
      const elsewhere = a.components.filter((c) => c !== root && providedOf(c).has(t));
      const hint = elsewhere.length
        ? ` ${display(t)} lives in the overlay of ${elsewhere.map((c) => `<${c.tag}>`).join(" or ")}, which is not on the path.`
        : "";
      errors.push(`${owner(root)}: ${display(t)} (${why}) is provided nowhere on the path, and is not one of the app's boundaries.${hint}`);
    }
  }
  return { services: catalog.services, files: catalog.files, needs };
}
