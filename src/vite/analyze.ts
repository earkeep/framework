import ts from "typescript";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { existsSync, readFileSync, globSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { filePath } from "./paths.ts";
import { analyzeViewModelUse, baseTypeArgument } from "./view_model_use.ts";
import { analyzeCreations, type Creations } from "./creates.ts";
import { analyzeServices, declareComponents } from "./services.ts";
import type { Analysis, Checks, ClassInfo, ComponentInfo, DepSpec, ProjectOptions, PropKind, ServicesContext } from "./types.ts";

const FRAMEWORK = "@earkeep/framework";
const kebab = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
const posix = (p: string) => p.split(sep).join("/");
const isCandidateFile = (file: string) => !/\.(stories|test|spec)\.tsx?$/.test(file) && !/[\\/]testing[\\/]/.test(file);
const display = (token: string) => token.split("#").pop()!.split("/").pop()!;

const CHECK_NAMES = ["functionProps", "eventFreeHandlers", "closureHandlers", "privateGetters"];

/** The `#name`s a getter's body reads, when it reads nothing else: `this.#key` standing as a value, with no call, no
 * other member of `this`, no other property access and no function in the body, so that nothing tracked can be read through it.
 * An empty list when the getter reads anything else (what it reads may be tracked), or no `#` field at all. */
function onlyPrivateReads(body: ts.Block, checker: ts.TypeChecker): string[] {
  const names: string[] = [];
  let other = false;
  const visit = (node: ts.Node) => {
    if (other) return;
    if (ts.isPropertyAccessExpression(node)) {
      if (
        node.expression.kind === ts.SyntaxKind.ThisKeyword &&
        ts.isPrivateIdentifier(node.name) &&
        // A private accessor runs inside the getter, and reads what it reads.
        checker.getSymbolAtLocation(node.name)?.valueDeclaration?.kind === ts.SyntaxKind.PropertyDeclaration
      ) {
        names.push(node.name.text.slice(1));
        return;
      }
      other = true;
      return;
    }
    if (
      ts.isCallExpression(node) ||
      ts.isNewExpression(node) ||
      ts.isTaggedTemplateExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isFunctionLike(node) ||
      node.kind === ts.SyntaxKind.ThisKeyword
    ) {
      other = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return other ? [] : [...new Set(names)];
}

/** Callees that run the function they are given before they return, by the name they are called with. */
const SYNC_CALLEES = new Set([
  "forEach",
  "map",
  "filter",
  "reduce",
  "reduceRight",
  "some",
  "every",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flatMap",
]);

/** Whether a function goes on running after it returns to its caller: an async function or a generator. */
function runsOn(fn: ts.FunctionLikeDeclaration): boolean {
  return !!fn.asteriskToken || !!ts.getModifiers(fn)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
}

/** The functions that run at once where they are written: a callback given to `forEach`, `map` and the like, a `new Promise`
 * executor, and a function called where it stands. */
function runAtOnce(node: ts.Node): ts.Node[] {
  // An async function or a generator runs on after the first `await` or `yield`: not at once.
  const functions = (nodes: readonly ts.Node[]) => nodes.filter((n) => (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && !runsOn(n));
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee) && SYNC_CALLEES.has(callee.name.text)) return functions(node.arguments.slice(0, 1));
    const called = ts.isParenthesizedExpression(callee) ? callee.expression : callee;
    return functions([called]);
  }
  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Promise")
    return functions((node.arguments ?? []).slice(0, 1));
  return [];
}

/** The key a method of the class is known by: `#name` for a private name, the name for a TypeScript `private` one. */
function privateMethodKey(member: ts.Node): string | undefined {
  // A static method is the class's, an async or generator method runs on after the constructor returns.
  if (!ts.isMethodDeclaration(member) || runsOn(member) || ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword))
    return undefined;
  if (ts.isPrivateIdentifier(member.name)) return member.name.text;
  const hidden = ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword);
  return hidden && ts.isIdentifier(member.name) ? member.name.text : undefined;
}

/** Walks the class the way the code runs: `building` is true in the constructor, in a field initializer and in a private method only
 * those call, where nothing yet runs later except a function made there that is kept (a callback). A nested class has its own names. */
function walkClass(cls: ts.ClassDeclaration, constructing: Set<string>, onNode: (node: ts.Node, building: boolean) => void) {
  const atOnce = new Set<ts.Node>();
  const visit = (node: ts.Node, building: boolean, member?: boolean): void => {
    if (ts.isFunctionLike(node) && !ts.isConstructorDeclaration(node) && !member && !(building && atOnce.has(node))) building = false;
    for (const f of runAtOnce(node)) atOnce.add(f);
    onNode(node, building);
    ts.forEachChild(node, (child) => {
      if (!ts.isClassLike(child)) visit(child, building);
    });
  };
  ts.forEachChild(cls, (member) => {
    // A static member runs on the class, with its own `this`.
    if (
      ts.isClassStaticBlockDeclaration(member) ||
      (ts.canHaveModifiers(member) && ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword))
    )
      return;
    const key = privateMethodKey(member);
    visit(member, ts.isConstructorDeclaration(member) || ts.isPropertyDeclaration(member) || (!!key && constructing.has(key)), true);
  });
}

/** The private methods only construction calls (the constructor, a field initializer, or another such method), which are no later
 * than the constructor itself. */
function constructionMethods(cls: ts.ClassDeclaration): Set<string> {
  const methods = new Set(cls.members.map(privateMethodKey).filter((k): k is string => !!k));
  const constructing = new Set<string>();
  for (;;) {
    const inside = new Set<string>();
    const outside = new Set<string>();
    walkClass(cls, constructing, (node, building) => {
      const name = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
          ? node.argumentExpression.text
          : undefined;
      if (name === undefined || !methods.has(name)) return;
      // Only a call on `this` is construction's use; handing the method out, binding it or calling it on another object is not.
      const onThis = (node as ts.PropertyAccessExpression).expression.kind === ts.SyntaxKind.ThisKeyword;
      const called = ts.isCallExpression(node.parent) && node.parent.expression === node;
      (building && onThis && called ? inside : outside).add(name);
    });
    const next = new Set([...inside].filter((k) => !outside.has(k)));
    if (next.size === constructing.size) return constructing;
    for (const k of next) constructing.add(k);
  }
}

/** A write to a `#name` after construction, and whether it is a `??=`, `||=` or `&&=`. */
interface Write {
  node: ts.Node;
  logical: boolean;
}

/** The `#name`s the class assigns to after construction: in a method, an accessor or a function, also one the constructor or a field
 * initializer sets up for later (a callback), but not the constructor's own statements, a private method only they call, or a
 * callback that runs at once (`forEach`, `map`, a `new Promise` executor). A field only those set is a constant, which a cached
 * getter reads correctly. A nested class has its own `#` names. */
function writtenLater(cls: ts.ClassDeclaration): Map<string, Write[]> {
  const written = new Map<string, Write[]>();
  const target = (node: ts.Node, site: Write): void => {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node))
      target(node.expression, site);
    else if (ts.isPropertyAccessExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ThisKeyword && ts.isPrivateIdentifier(node.name)) {
        const name = node.name.text.slice(1);
        written.set(name, [...(written.get(name) ?? []), site]);
      }
    } else if (ts.isArrayLiteralExpression(node)) node.elements.forEach((e) => target(e, site));
    else if (ts.isSpreadElement(node)) target(node.expression, site);
    else if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) target(ts.isPropertyAssignment(property) ? property.initializer : property, site);
    } else if (ts.isSpreadAssignment(node)) target(node.expression, site);
  };
  const logical = [ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken];
  walkClass(cls, constructionMethods(cls), (node, building) => {
    if (building) return;
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) target(node.initializer, { node, logical: false });
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    )
      target(node.left, { node, logical: logical.includes(node.operatorToken.kind) });
    else if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
    )
      target(node.operand, { node, logical: false });
  });
  return written;
}

/** BLD-22: the getters of `cls` that read only `#` fields the class changes. A `#` field is not observable and a getter is cached
 * until something it tracked changes, so such a getter is worked out once and never again. A lazy `??=` in the getter itself that
 * is the field's only write sets it once, which a cached getter reads correctly. */
function privateGetters(cls: ts.ClassDeclaration, checker: ts.TypeChecker, where: (node: ts.Node) => string): string[] {
  const out: string[] = [];
  const written = writtenLater(cls);
  for (const member of cls.members) {
    if (!ts.isGetAccessorDeclaration(member) || !member.body || ts.isPrivateIdentifier(member.name)) continue;
    if (ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) continue;
    const changed = (f: string) => written.get(f)?.some((w) => !(w.logical && w.node.pos >= member.pos && w.node.end <= member.end));
    const fields = onlyPrivateReads(member.body, checker).filter(changed);
    if (!fields.length) continue;
    const list = fields.map((f) => `#${f}`).join(", ");
    out.push(
      `${cls.name?.text}.${member.name.getText()} (${where(member)}) reads only ${list}, which cannot be observed: the getter is worked out once and never again, and what reads it is never told of a change (BLD-22). Declare ${fields.length > 1 ? "them" : "it"} with TypeScript private instead of #, under a name the getter does not have, so that it is tracked, or read a tracked field in the getter.`,
    );
  }
  return out;
}

export class Project {
  // Plain fields, not parameter properties: Vite loads this plugin with
  // Node's type stripping, which takes only erasable syntax.
  readonly root: string;
  readonly config: ProjectOptions;
  /** The severity each check of handlers and props reports at (BLD-13 to BLD-15). */
  readonly checks: Checks;
  readonly srcBase: string;
  private files = new Set<string>();
  /** What `include` matched at the last scan, before the filter. */
  private candidates = new Set<string>();
  /** The filter's answer for each file, with the modification time it was given for: a scan asks for every file. */
  private admitted = new Map<string, { mtime: number; ok: boolean }>();
  private extra = new Set<string>();
  private versions = new Map<string, number>();
  private projectVersion = 0;
  private service: ts.LanguageService;
  private options: ts.CompilerOptions;
  /** The entry modules (absolute) the `entries` pages load, and the custom tags in those pages' bodies. */
  entryScripts: string[] = [];
  entryTags: { tag: string; file: string }[] = [];
  private cached: { program: ts.Program; analysis: Analysis } | null = null;

  constructor(root: string, config: ProjectOptions) {
    this.root = root;
    this.config = config;
    this.checks = { functionProps: "error", eventFreeHandlers: "error", closureHandlers: "off", privateGetters: "error", ...config.checks };
    for (const [name, severity] of Object.entries(this.checks)) {
      if (severity !== "error" && severity !== "warn" && severity !== "off")
        throw new Error(`earkeep: checks.${name} is ${JSON.stringify(severity) ?? "undefined"}; it must be "error", "warn" or "off".`);
    }
    for (const name of Object.keys(this.checks)) {
      if (!CHECK_NAMES.includes(name)) throw new Error(`earkeep: checks.${name} is not a check; the checks are ${CHECK_NAMES.join(", ")}.`);
    }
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
    this.candidates = new Set(
      // Files only: a folder can match the glob too (a test runner's `__screenshots__/x.test.ts`).
      globSync(this.config.include, { cwd: this.root, withFileTypes: true })
        .filter((d) => !d.isDirectory())
        .map((d) => filePath(this.root, d.parentPath, d.name))
        .filter((f) => !f.includes("/node_modules/") && /\.tsx?$/.test(f) && !f.endsWith(".d.ts")),
    );
    this.files = new Set([...this.candidates].filter((f) => this.admits(f)));
    for (const f of this.admitted.keys()) if (!this.candidates.has(f)) this.admitted.delete(f);
    this.scanEntries();
    this.cached = null;
    this.projectVersion++;
  }

  private scanEntries() {
    this.entryScripts = [];
    this.entryTags = [];
    for (const page of (this.config.entries ?? []).flatMap((g) => globSync(g, { cwd: this.root }))) {
      const file = filePath(this.root, page);
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/<script\b[^>]*(?<![\w-])src=["']([^"']+)["']/g)) {
        const src = m[1].split(/[?#]/)[0];
        // Absolute to the page's own folder (the app's Vite root), else to the project's root.
        const script = [join(dirname(file), src.replace(/^\//, "")), join(this.root, src)]
          .map((f) => filePath(f))
          .find((f) => existsSync(f));
        if (script && !this.entryScripts.includes(script)) {
          this.entryScripts.push(script);
          this.extra.add(script);
        }
      }
      const body = text.slice(Math.max(text.search(/<body[\s>]/i), 0));
      for (const m of body.matchAll(/<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g)) this.entryTags.push({ tag: m[1], file });
    }
  }

  /** Whether the `filter` option takes a candidate file; a file gone since the glob matched it is not taken. */
  private admits(f: string): boolean {
    const filter = this.config.filter;
    if (!filter) return true;
    const mtime = statSync(f, { throwIfNoEntry: false })?.mtimeMs;
    if (mtime === undefined) return false;
    const seen = this.admitted.get(f);
    if (seen?.mtime === mtime) return seen.ok;
    const ok = filter(f, readFileSync(f, "utf8"));
    this.admitted.set(f, { mtime, ok });
    return ok;
  }

  includes(file: string) {
    return this.files.has(filePath(file));
  }

  /** Make the type checker see a file outside `include` (a test that names a type for fake, or for provide). */
  addFile(file: string) {
    const f = filePath(file);
    if (this.files.has(f) || this.extra.has(f)) return;
    this.extra.add(f);
    this.projectVersion++;
    this.cached = null;
  }

  /** A file changed. Answers whether that brought it into the sources or took it out (the `filter` option). */
  changed(file: string): boolean {
    const f = filePath(file);
    this.versions.set(f, (this.versions.get(f) ?? 0) + 1);
    this.projectVersion++;
    this.cached = null;
    if (!this.candidates.has(f)) return false;
    // Asked again even at the same modification time: two writes within its resolution.
    this.admitted.delete(f);
    if (this.admits(f) === this.files.has(f)) return false;
    if (this.files.has(f)) this.files.delete(f);
    else this.files.add(f);
    return true;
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

  /** The app folder (the `apps` option) a file is under, or "" when no app owns it. */
  scopeOf(file: string): string {
    const f = filePath(file);
    return this.config.apps?.find((app) => f.startsWith(`${app}/`)) ?? "";
  }

  fileKey(file: string): string {
    const f = posix(file);
    const nm = f.lastIndexOf("/node_modules/");
    if (nm >= 0) return `npm:${f.slice(nm + "/node_modules/".length).replace(/\.d\.ts$|\.tsx?$/, "")}`;
    if (/\/typescript\/lib\/lib\./.test(f)) return "global";
    // A file of a package is named by the package and its place in it (@earkeep/files/files_view_model), not by where
    // the app that builds it stands, so a token is the same in every app and every build.
    const pkg = this.packageOf(dirname(f));
    if (pkg) {
      const key = `${pkg.name}/${posix(relative(pkg.dir, f))
        .replace(/^src\//, "")
        .replace(/\.(d\.)?tsx?$/, "")}`;
      this.keyPackages.set(key, pkg.name);
      return key;
    }
    let rel = posix(relative(this.srcBase, file));
    if (rel.startsWith("..")) rel = posix(relative(this.root, file));
    return rel.replace(/\.(d\.)?tsx?$/, "");
  }

  /** The nearest package.json with a name at or above `dir`. */
  private packages = new Map<string, { dir: string; name: string } | null>();
  private packageOf(dir: string): { dir: string; name: string } | null {
    if (this.packages.has(dir)) return this.packages.get(dir)!;
    const manifest = join(dir, "package.json");
    let found: { dir: string; name: string } | null = null;
    if (existsSync(manifest)) {
      try {
        const name = (JSON.parse(readFileSync(manifest, "utf8")) as { name?: unknown }).name;
        if (typeof name === "string") found = { dir, name };
      } catch {
        // A manifest that does not parse names nothing: look above it.
      }
    }
    if (!found && dirname(dir) !== dir) found = this.packageOf(dirname(dir));
    this.packages.set(dir, found);
    return found;
  }

  /** The package each file key was made under (`@earkeep/ui/atoms/button` is of `@earkeep/ui`), kept as `fileKey` makes them. */
  private keyPackages = new Map<string, string>();

  /** The name of the package a token's file belongs to, or null for a token of a dependency, of the language's own
   * library or of a file no package owns. Answers for the files whose keys `fileKey` has made, which every token of the
   * analysis has. */
  packageOfToken(token: string): string | null {
    return this.keyPackages.get(token.split("#")[0]) ?? null;
  }

  tokenFor(file: string, name: string): string {
    const key = this.fileKey(file);
    return `${key}#${name}`;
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
  private warnings: string[] = [];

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

    for (const component of components) this.jsxTags(component, componentsByClass);

    const recipes = new Map<string, { cls: ClassInfo; deps: DepSpec[] }>();
    for (const cls of this.classes) {
      if (componentsByClass.has(cls) || this.isComponentClass(cls) || cls.extendsOther || !cls.candidate) continue;
      if (!cls.exported || cls.abstract) continue;
      recipes.set(cls.token, { cls, deps: this.deps(cls) });
    }

    // What the decorated views declare, before the root is looked at.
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
      .filter((s) => /\.stories\.tsx?$/.test(s.fileName))
      .map((s) => ({ file: filePath(s.fileName), order: this.exportOrder(s) }));

    const byTag = new Map<string, ComponentInfo[]>();
    for (const c of components) byTag.set(c.tag, [...(byTag.get(c.tag) ?? []), c]);
    let creations: Creations | undefined;
    const analysis: Analysis = {
      classes: this.classes,
      byFileAndName: new Map(this.classes.map((c) => [`${c.file}#${c.name}`, c])),
      components,
      componentsByClass,
      recipes,
      root,
      pageElements: this.pageElements,
      topLevel: this.topLevel,
      pageChildren: this.pageChildren,
      stories,
      errors: this.errors,
      warnings: this.warnings,
      checks: this.project.checks,
      viewModelUse: [],
      services: undefined as never,
      isExternal: (token) => this.isExternal(token),
      scopeOf: (file) => this.project.scopeOf(file),
      creations: () => (creations ??= this.creations(analysis)),
      viewKey: (c) => (byTag.get(c.tag)!.length > 1 ? `${c.tag}#${c.cls.token}` : c.tag),
      componentForTag: (tag, fromFile) => {
        const list = byTag.get(tag) ?? [];
        if (list.length < 2) return list[0];
        const scope = this.project.scopeOf(fromFile);
        return list.find((c) => this.project.scopeOf(c.cls.file) === scope) ?? list.find((c) => !this.project.scopeOf(c.cls.file));
      },
    };
    services.analysis = analysis;
    analysis.services = analyzeServices(services, catalog);
    this.check(analysis);
    const use = analyzeViewModelUse({ checker: this.checker, rel: (file) => this.rel(file) }, components, (c) => this.chain(c.cls));
    analysis.viewModelUse = use.uses;
    this.errors.push(...use.errors);
    for (const event of use.events) this.report("eventFreeHandlers", event);
    for (const cls of this.classes) {
      // An element's getters are plain, and so are those of a class the plugin leaves alone (it extends a class outside the scan).
      if (cls.extendsOther || this.chain(cls).some((c) => c.frameworkBase)) continue;
      for (const finding of privateGetters(cls.node, this.checker, (node) => {
        const source = node.getSourceFile();
        return `${this.rel(source.fileName)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
      }))
        this.report("privateGetters", finding);
    }
    return analysis;
  }

  private creations(a: Analysis): Creations {
    const nodes = new Set([...a.components.map((c) => c.cls.token), ...a.services.services.keys()]);
    const entryFiles = new Map(this.project.entryScripts.map((f) => [f, this.rel(f)]));
    return analyzeCreations({
      program: this.program,
      checker: this.checker,
      // The code the app runs: not the dependencies, nor stories, tests and testing folders.
      readable: (file) =>
        !file.includes("/node_modules/") && !file.endsWith(".d.ts") && (isCandidateFile(file) || entryFiles.has(filePath(file))),
      nodeOf: (decl) => {
        const info = this.byNode.get(decl);
        return info && nodes.has(info.token) ? info.token : null;
      },
      tagToken: (tag, file) => a.componentForTag(tag, file)?.cls.token ?? null,
      isHtml: (id) => this.project.frameworkName(id) === "html",
      entryFiles,
      entryTags: this.project.entryTags,
      rel: (file) => this.rel(file),
    });
  }

  /** The elements a view draws with JSX component tags (`<ButtonElement/>`) are its template tags too, as the
   * `<x-button>` of an `html` template are (found by their text). */
  private jsxTags(component: ComponentInfo, byClass: Map<ClassInfo, ComponentInfo>) {
    if (!component.cls.node.getSourceFile().fileName.endsWith(".tsx")) return;
    const visit = (node: ts.Node) => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && !ts.isJsxNamespacedName(node.tagName)) {
        const name = ts.isPropertyAccessExpression(node.tagName) ? node.tagName.name : node.tagName;
        if (name.kind !== ts.SyntaxKind.ThisKeyword && !(ts.isIdentifier(name) && /^[a-z]|-/.test(name.text))) {
          let symbol = this.checker.getSymbolAtLocation(name);
          if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.checker.getAliasedSymbol(symbol);
          const decl = symbol?.declarations?.find(ts.isClassDeclaration);
          const used = decl && this.byNode.get(decl);
          const tag = used && byClass.get(used)?.tag;
          if (tag && !component.templateTags.includes(tag)) component.templateTags.push(tag);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(component.cls.node);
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

  /** The class and the classes it extends, nearest first. */
  private chain(cls: ClassInfo): ClassInfo[] {
    const out: ClassInfo[] = [];
    for (let c: ClassInfo | undefined = cls; c; c = c.base) out.push(c);
    return out;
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
    // Through generic bases too: `class MainView extends Base<MainViewModel>` over `class Base<V> extends ViewElement<V>`.
    const chain = this.chain(cls);
    const vmNode = fb.kind === "view" ? baseTypeArgument(chain, 0) : undefined;
    const propsNode = baseTypeArgument(chain, fb.kind === "view" ? 1 : 0);
    const vm = vmNode ? this.project.typeSpec(vmNode) : null;
    if (fb.kind === "view" && vm?.kind !== "token") {
      this.errors.push(
        `View element ${cls.name} (${this.rel(cls.file)}) must name its ViewModel interface as the first type argument of ViewElement.`,
      );
    }
    const propsSpec = propsNode ? this.project.typeSpec(propsNode) : null;

    // A decorated view says what it needs, exactly: only the tags of its own class count, not the file's.
    const text = ts.getDecorators(node)?.length ? node.getText() : cls.node.getSourceFile().text;
    // Elements it draws in a template, and elements it makes with document.createElement("x-…") to put in the page itself.
    const tagPattern = "[a-z][a-z0-9]*(?:-[a-z0-9]+)+";
    const templateTags = [
      ...new Set(
        [
          ...text.matchAll(new RegExp(`<(${tagPattern})`, "g")),
          ...text.matchAll(new RegExp(`createElement\\(\\s*["'\`](${tagPattern})["'\`]`, "g")),
        ].map((m) => m[1]),
      ),
    ];

    return {
      cls,
      kind: fb.kind,
      tag,
      customTag: !!customTag,
      vmToken: vm?.kind === "token" ? vm.token : undefined,
      propsToken: propsSpec?.kind === "token" ? propsSpec.token : undefined,
      props: propsNode ? this.propKinds(propsNode, cls) : {},
      propTypes: propsNode ? this.propTypes(propsNode) : {},
      events: this.declaredEvents(node),
      templateTags,
    };
  }

  /** The events a component declares, each as the `CustomEvent` a parent's handler receives: read off the type-only
   * `"~events"` member its base gives it, through whatever generic bases lie between. */
  private declaredEvents(node: ts.ClassDeclaration): Record<string, ts.Type> {
    const member = this.checker.getTypeAtLocation(node).getProperty("~events");
    const out: Record<string, ts.Type> = {};
    if (!member) return out;
    const map = this.checker.getNonNullableType(this.checker.getTypeOfSymbolAtLocation(member, node));
    for (const prop of map.getProperties()) out[prop.name] = this.checker.getTypeOfSymbolAtLocation(prop, node);
    return out;
  }

  /** Reports what a check found, as its severity says: an error or a warning. */
  private report(check: keyof Checks, message: string) {
    const severity = this.project.checks[check];
    if (severity === "error") this.errors.push(message);
    else if (severity === "warn") this.warnings.push(message);
  }

  /** The type of each prop, as the element's parent writes it. */
  private propTypes(node: ts.TypeNode): Record<string, ts.Type> {
    const out: Record<string, ts.Type> = {};
    for (const prop of this.checker.getTypeFromTypeNode(node).getProperties())
      out[prop.name] = this.checker.getTypeOfSymbolAtLocation(prop, node);
    return out;
  }

  private propKinds(node: ts.TypeNode, cls: ClassInfo): Record<string, PropKind> {
    const type = this.checker.getTypeFromTypeNode(node);
    const out: Record<string, PropKind> = {};
    for (const prop of type.getProperties()) {
      const t = this.checker.getNonNullableType(this.checker.getTypeOfSymbolAtLocation(prop, node));
      out[prop.name] = this.kindOf(t);
      // Props carry data; a child tells its parent what happened with an event (BLD-13).
      if (this.project.checks.functionProps !== "off" && (t.isUnion() ? t.types : [t]).some((x) => x.getCallSignatures().length > 0)) {
        const declaration = prop.declarations?.[0] ?? node;
        const { line } = declaration.getSourceFile().getLineAndCharacterOfPosition(declaration.getStart());
        this.report(
          "functionProps",
          `${cls.name} (${this.rel(cls.file)}) declares its prop ${prop.name} as a function (${this.rel(declaration.getSourceFile().fileName)}:${line + 1}). A prop carries data: declare an event the element sends instead, and bind a handler to it (BLD-13).`,
        );
      }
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

  private exportOrder(source: ts.SourceFile): string[] {
    const names: string[] = [];
    for (const st of source.statements) {
      if (ts.isVariableStatement(st) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.push(d.name.text);
      }
    }
    return names;
  }

  /** The other elements index.html names beside the root, found with it. */
  private pageElements: ComponentInfo[] = [];
  /** The root, then the other views and elements in index.html that are in no other custom element. */
  private topLevel: ComponentInfo[] = [];
  /** The elements index.html puts inside a view, by that view: its children as much as those of its template. */
  private pageChildren = new Map<ComponentInfo, ComponentInfo[]>();

  /** The root: the plugin's `root` option, else the first view index.html names (a page of UI elements alone has its first
   * one, which needs no declaration). Every other element index.html names is in `pageElements`; the top-level ones are held to the
   * boundaries (DI-17), and a view declares its container, checked with the others. */
  private rootComponent(components: ComponentInfo[]): ComponentInfo | null {
    this.pageElements = [];
    this.topLevel = [];
    this.pageChildren = new Map();
    const html = join(this.project.root, "index.html");
    const occurrences = (existsSync(html) ? pageTags(readFileSync(html, "utf8")) : [])
      .map(({ tag, ancestors }) => ({ component: components.find((c) => c.tag === tag), ancestors }))
      .filter((o): o is { component: ComponentInfo; ancestors: string[] } => !!o.component);
    const found = [...new Set(occurrences.map((o) => o.component))];
    const named = this.project.config.root;
    let root: ComponentInfo | undefined;
    if (named) {
      root = components.find((c) => c.cls.name === named);
      if (!root) {
        this.errors.push(`The root view ${named} (the plugin's root option) is not a view of this project.`);
        return null;
      }
    } else {
      root = found.find((c) => c.kind === "view") ?? found[0];
      if (!root) return null;
    }
    this.pageElements = found.filter((c) => c !== root);
    // Only a view's overlay answers for what is inside it: an element nested in a view is that view's child, as one in its
    // template is, and its needs are the view's. An element in no view (beside the root, or in a UI element or a custom element
    // of another library) has nothing above it to provide for it: it is held to the boundaries like the root.
    const viewOf = (ancestors: string[]) => {
      const tag = [...ancestors].reverse().find((t) => components.find((c) => c.tag === t)?.kind === "view");
      return tag && components.find((c) => c.tag === tag);
    };
    const top = new Set<ComponentInfo>([root]);
    for (const { component, ancestors } of occurrences) {
      const parent = viewOf(ancestors);
      if (!parent) top.add(component);
      else this.pageChildren.set(parent, [...new Set([...(this.pageChildren.get(parent) ?? []), component])]);
    }
    this.topLevel = [...top];
    if (root.kind === "view" && !root.declared) {
      const which = named ? `${named} is the root view` : `<${root.tag}> is the root element in index.html`;
      this.errors.push(`${which}, so it must declare what it provides: add \`@container<[Provides], [Needs]>()\` to ${root.cls.name}.`);
    }
    return root;
  }

  // Build errors.

  private check(a: Analysis) {
    // Tag collisions. Two apps' elements never meet (an app is built with the packages it uses, not with another app),
    // so they may share a tag; a package's element meets its own package's and every app's, so it may not.
    const tags = new Map<string, ComponentInfo[]>();
    for (const c of a.components) tags.set(c.tag, [...(tags.get(c.tag) ?? []), c]);
    for (const [tag, list] of tags) {
      const scopes = list.map((c) => a.scopeOf(c.cls.file));
      const apps = new Set(scopes.filter(Boolean));
      const clashes = new Set<string>();
      // Each app with the shared elements, and the shared elements alone (when no app defines the tag).
      for (const scope of apps.size ? apps : [""]) {
        const group = list.filter((_, i) => !scopes[i] || scopes[i] === scope);
        if (group.length > 1) clashes.add(group.map((c) => `${c.cls.name} in ${this.rel(c.cls.file)}`).join(" and "));
      }
      for (const clash of clashes) this.errors.push(`Two elements are named <${tag}>: ${clash}. Set static tag on one of them.`);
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
            if (name === "watch" || name === "effect" || name === "selector") {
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
  }

  /** By name, by full token, or by a prefix of the token ending in "*". */
  private isExternal(token: string): boolean {
    return (this.project.config.external ?? []).some((e) =>
      e.endsWith("*") ? token.startsWith(e.slice(0, -1)) : e === token || e === display(token),
    );
  }
}

// What index.html puts in the page.

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
type Template = DefaultTreeAdapterMap["element"] & { content: DefaultTreeAdapterMap["documentFragment"] };

const HTML = "http://www.w3.org/1999/xhtml";

/** Every custom element in the page (a name with a dash, lowercased by the parser, in the HTML namespace: an element in an
 * svg is never upgraded), in document order, with the tags of the custom elements around it, outermost first (a declarative
 * shadow root's host is around what it holds). Comments, the text of scripts, styles and textareas, and attribute values are
 * not elements. A `<template>` holds nothing the page shows, except a declarative shadow root (`shadowrootmode` open or
 * closed), whose content is its host's own. */
export function pageTags(html: string): { tag: string; ancestors: string[] }[] {
  const found: { tag: string; ancestors: string[] }[] = [];
  const walk = (node: Node, ancestors: string[]) => {
    let around = ancestors;
    if ("tagName" in node) {
      if (node.tagName.includes("-") && node.namespaceURI === HTML) {
        found.push({ tag: node.tagName, ancestors });
        around = [...ancestors, node.tagName];
      }
      if (node.tagName === "template") {
        const element = node as Element;
        if (element.attrs.some((a) => a.name === "shadowrootmode" && /^(open|closed)$/i.test(a.value)))
          walk((element as Template).content, ancestors);
        return;
      }
    }
    if ("childNodes" in node) node.childNodes.forEach((child) => walk(child, around));
  };
  walk(parse(html), []);
  return found;
}
