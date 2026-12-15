import ts from "typescript";
import { isEventType } from "./bind/handler.ts";
import type { ClassInfo, ComponentInfo, ViewModelUse } from "./types.ts";

interface Context {
  checker: ts.TypeChecker;
  rel: (file: string) => string;
}

const EQUALITY = [
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
];
const THIS_ARG = ["bind", "call", "apply"];
const sorted = (set: Set<string>) => [...set].sort();
/** `CheckFlags.Readonly`, which the compiler does not export. */
const READONLY_CHECK_FLAG = 8;
/** `CheckFlags.Mapped`. */
const MAPPED_CHECK_FLAG = 262144;
const ASSIGNMENT = (kind: ts.SyntaxKind) => kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

/** Where `node` stands among the arguments of a call; `new vm` has none. */
const argumentIndex = (call: ts.CallExpression | ts.NewExpression, node: ts.Node) => call.arguments?.indexOf(node as ts.Expression) ?? -1;

/** Reads the way the code of one view reaches its ViewModel: `render(vm)`, `rendered(vm)` and `connected(vm)` of the class and of the
 * views it extends, and from there every function that is given `vm`, or something made from it. */
class Follower {
  readonly read = new Set<string>();
  readonly written = new Set<string>();
  readonly called = new Set<string>();
  readonly passed = new Set<string>();
  escaped: string | undefined;
  private checker: ts.TypeChecker;
  private members: Set<string>;
  private seen = new Map<object, Set<string>>();

  private rel: (file: string) => string;

  constructor(checker: ts.TypeChecker, members: Set<string>, rel: (file: string) => string) {
    this.checker = checker;
    this.members = members;
    this.rel = rel;
  }

  /** `src/file.ts:12`, where the node is. */
  private where(node: ts.Node) {
    const source = node.getSourceFile();
    return `${this.rel(source.fileName)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  }

  /** Whether `owner` is new to the walk for `key`, and now taken. */
  private first(owner: object, key: string) {
    const keys = this.seen.get(owner) ?? new Set<string>();
    this.seen.set(owner, keys);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  }

  /**
   * `vm` is a parameter, or a local: follow every use of it inside `scope`. With a `key` it is an object that
   * holds the ViewModel as that property (`walk({ vm, out })`): follow `w.vm`, `const { vm } = w`, and `w` itself
   * as it goes on to other functions.
   */
  parameter(param: ts.ParameterDeclaration | ts.VariableDeclaration | ts.BindingElement, scope: ts.Node, key?: string) {
    if (!this.first(param, key ?? "")) return;
    const owner = param.parent as ts.FunctionLikeDeclaration;
    if (ts.isParameter(param) && owner.body && !ts.isArrowFunction(owner) && this.usesArguments(owner.body))
      return this.skip(`its function reads \`arguments\`, which holds it (${this.where(owner)})`);
    if (ts.isObjectBindingPattern(param.name))
      return key === undefined ? this.destructure(param.name) : this.unpack(param.name, key, scope);
    const symbol = this.checker.getSymbolAtLocation(param.name);
    const name = param.name.getText();
    this.walk(
      scope,
      (node) => (ts.isIdentifier(node) && node.text === name && node !== param.name && this.symbolOf(node) === symbol ? node : undefined),
      key,
    );
  }

  /** Whether `arguments` is read in `body`, outside the functions nested in it that have their own. */
  private usesArguments(body: ts.Node): boolean {
    const visit = (node: ts.Node): boolean => {
      // A name (`o.arguments`, `{ arguments: 1 }`, `{ arguments: x } = o`, `arguments() {}`) is not the array-like; types hold none.
      if (ts.isTypeNode(node)) return false;
      if (ts.isIdentifier(node)) {
        const parent = node.parent;
        const name =
          (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
          (ts.isBindingElement(parent) && parent.propertyName === node) ||
          ((ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent)) && parent.name === node);
        return node.text === "arguments" && !name;
      }
      if (ts.isFunctionLike(node) && !ts.isArrowFunction(node)) return false;
      return ts.forEachChild(node, visit) === true;
    };
    return visit(body);
  }

  /** `const { vm, other } = holder`: the element that takes the property the ViewModel is held as. */
  private unpack(pattern: ts.ObjectBindingPattern, key: string, scope: ts.Node) {
    for (const element of pattern.elements) {
      const name = element.propertyName ?? element.name;
      if (element.dotDotDotToken || !ts.isIdentifier(name))
        this.skip(`an object that holds it is spread or destructured by a computed name (${this.where(element)})`);
      else if (name.text === key) this.parameter(element, scope);
    }
  }

  /** `holder`, an object that holds the ViewModel as `key`, is used here. */
  private holder(expression: ts.Expression, key: string) {
    let node = expression;
    while (ts.isParenthesizedExpression(node.parent) || ts.isAsExpression(node.parent) || ts.isNonNullExpression(node.parent)) {
      node = node.parent;
    }
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
      if (parent.name.text === key) this.reference(parent);
      return;
    }
    if (ts.isElementAccessExpression(parent) && parent.expression === node) {
      const at = parent.argumentExpression;
      if (!ts.isStringLiteralLike(at))
        return this.skip(`a member of an object that holds it is chosen at run time (${this.where(parent)})`);
      if (at.text === key) this.reference(parent);
      return;
    }
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      const index = argumentIndex(parent, node);
      if (index >= 0) return this.handOver(parent, index, key);
    }
    if (ts.isVariableDeclaration(parent) && parent.initializer === node) {
      return this.parameter(
        parent,
        ts.findAncestor(parent, (n) => ts.isBlock(n) || ts.isSourceFile(n) || ts.isFunctionLike(n))!,
        key,
      );
    }
    this.skip(`an object that holds it is used as a value (${this.where(parent)}: ${parent.getText().slice(0, 40)})`);
  }

  /** The view keeps vm in a field (`this.#vm = vm`) to use it from its handlers: follow every use of the field. */
  private field(access: ts.PropertyAccessExpression) {
    this.followField(this.checker.getSymbolAtLocation(access.name)!, access.name.text, ts.findAncestor(access, ts.isClassLike)!);
  }

  /** The view reaches its ViewModel through `this.vm`, the getter the framework's `ViewElement` holds it with (a handler
   * passed by path, a public method): follow every use of it in `cls`, the class of the view or one it extends. A class
   * that declares a `vm` of its own has another symbol, and keeps the field's own treatment. */
  held(cls: ts.ClassDeclaration) {
    const type = this.checker.getDeclaredTypeOfSymbol(this.checker.getSymbolAtLocation(cls.name!)!);
    const symbol = this.checker.getPropertyOfType(type, "vm");
    const owner = symbol?.declarations?.find(ts.isGetAccessorDeclaration)?.parent as ts.ClassDeclaration | undefined;
    if (symbol && owner?.name?.text === "ViewElement") this.followField(symbol, "vm", cls);
  }

  /** Every use of the property `symbol` of the class `cls` through `this`: `this.vm`, `(this as X).vm`, `const { vm } = this`. */
  private followField(symbol: ts.Symbol, name: string, cls: ts.ClassLikeDeclaration) {
    if (!this.first(symbol, "")) return;
    this.walk(
      cls,
      (node) => {
        if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectBindingPattern(node.name) && this.isThis(node.initializer)) {
          const scope = ts.findAncestor(node, (n) => ts.isBlock(n) || ts.isSourceFile(n) || ts.isFunctionLike(n))!;
          for (const element of node.name.elements) {
            const key = element.propertyName ?? element.name;
            if (!element.dotDotDotToken && ts.isIdentifier(key) && key.text === name) this.parameter(element, scope);
          }
          return undefined;
        }
        return ts.isPropertyAccessExpression(node) &&
          this.isThis(node.expression) &&
          node.name.text === name &&
          this.sameMember(this.checker.getSymbolAtLocation(node.name), symbol)
          ? node
          : undefined;
      },
      undefined,
      (node) =>
        node !== cls &&
        (ts.isClassLike(node) ||
          ts.isFunctionExpression(node) ||
          ts.isFunctionDeclaration(node) ||
          ((ts.isMethodDeclaration(node) || ts.isAccessor(node)) && ts.isObjectLiteralExpression(node.parent))),
    );
  }

  /** Whether two symbols are one member: a member of a generic class is a new symbol for each instantiation, with the same declaration. */
  private sameMember(a: ts.Symbol | undefined, b: ts.Symbol) {
    return a === b || (!!a?.declarations?.[0] && a.declarations[0] === b.declarations?.[0]);
  }

  /** `this`, possibly cast or parenthesised. */
  private isThis(expression: ts.Expression): boolean {
    return (
      expression.kind === ts.SyntaxKind.ThisKeyword ||
      ((ts.isParenthesizedExpression(expression) ||
        ts.isAsExpression(expression) ||
        ts.isNonNullExpression(expression) ||
        ts.isSatisfiesExpression(expression)) &&
        this.isThis(expression.expression))
    );
  }

  /** Every node under `scope` that `refers` says is the ViewModel. */
  private walk(scope: ts.Node, refers: (node: ts.Node) => ts.Expression | undefined, key?: string, stop?: (node: ts.Node) => boolean) {
    const visit = (node: ts.Node) => {
      if (stop?.(node)) return;
      // A type position (`typeof vm.a`) holds no value use.
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
      const found = refers(node);
      if (found) key === undefined ? this.reference(found) : this.holder(found, key);
      ts.forEachChild(node, visit);
    };
    visit(scope);
  }

  /** The variable an identifier names; a shorthand property (`{ vm }`) names the variable, not the property. */
  private symbolOf(id: ts.Identifier) {
    return ts.isShorthandPropertyAssignment(id.parent)
      ? this.checker.getShorthandAssignmentValueSymbol(id.parent)
      : this.checker.getSymbolAtLocation(id);
  }

  private destructure(pattern: ts.ObjectBindingPattern) {
    for (const element of pattern.elements) {
      const key = element.propertyName ?? element.name;
      if (element.dotDotDotToken || !ts.isIdentifier(key))
        this.skip(`it is spread or destructured by a computed name (${this.where(element)})`);
      else this.read.add(key.text);
    }
  }

  private skip(reason: string) {
    this.escaped ??= reason;
  }

  private reference(expression: ts.Expression) {
    let node = expression;
    while (
      ts.isParenthesizedExpression(node.parent) ||
      ts.isAsExpression(node.parent) ||
      ts.isNonNullExpression(node.parent) ||
      ts.isSatisfiesExpression(node.parent)
    ) {
      node = node.parent;
    }
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node) return this.access(parent, parent.name.text);
    if (ts.isElementAccessExpression(parent) && parent.expression === node) {
      const key = parent.argumentExpression;
      if (ts.isStringLiteralLike(key)) return this.access(parent, key.text);
      return this.skip(`a member is chosen at run time (${this.where(parent)})`);
    }
    // The `this` of a bound method (`vm.save.bind(vm)`): no member of it is reached.
    if (
      ts.isCallExpression(parent) &&
      parent.arguments[0] === node &&
      ts.isPropertyAccessExpression(parent.expression) &&
      THIS_ARG.includes(parent.expression.name.text)
    )
      return;
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      const index = argumentIndex(parent, node);
      if (index >= 0) return this.handOver(parent, index);
    }
    if (ts.isVariableDeclaration(parent) && parent.initializer === node) {
      const scope = ts.findAncestor(parent, (n) => ts.isBlock(n) || ts.isSourceFile(n) || ts.isFunctionLike(n))!;
      return this.parameter(parent, scope);
    }
    // Tested for presence (`if (vm)`, `!vm`, `vm && …`, `vm ? … : …`).
    if (
      (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken) ||
      (ts.isIfStatement(parent) && parent.expression === node) ||
      (ts.isConditionalExpression(parent) && parent.condition === node)
    ) {
      return;
    }
    // `"a" in vm` reads `a`; `key in vm` chooses a member at run time.
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.InKeyword && parent.right === node) {
      if (ts.isStringLiteralLike(parent.left)) return void this.read.add(parent.left.text);
      return this.skip(`a member is chosen at run time (${this.where(parent)})`);
    }
    // Compared, or the field itself (re)assigned: no member of it is reached.
    if (
      ts.isBinaryExpression(parent) &&
      (EQUALITY.includes(parent.operatorToken.kind) ||
        (parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) ||
        (parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken))
    )
      return;
    const left =
      ts.isBinaryExpression(parent) && parent.right === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
        ? parent.left
        : undefined;
    if (left && ts.isPropertyAccessExpression(left) && this.isThis(left.expression)) return this.field(left);
    if (ts.isShorthandPropertyAssignment(parent) || (ts.isPropertyAssignment(parent) && parent.initializer === node)) {
      return this.enclosed(parent);
    }
    this.skip(`it is used as a value (${this.where(parent)}: ${parent.getText().slice(0, 40)})`);
  }

  /** `{ vm }` or `{ key: vm }`: the object goes on as an argument or into a local, and the ViewModel is its property. */
  private enclosed(property: ts.ShorthandPropertyAssignment | ts.PropertyAssignment) {
    const key = property.name;
    const literal = property.parent;
    let node: ts.Expression = literal;
    while (ts.isParenthesizedExpression(node.parent) || ts.isAsExpression(node.parent) || ts.isSatisfiesExpression(node.parent)) {
      node = node.parent;
    }
    const parent = node.parent;
    if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) {
      if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
        const index = argumentIndex(parent, node);
        if (index >= 0) return this.handOver(parent, index, key.text);
      }
      if (ts.isVariableDeclaration(parent) && parent.initializer === node) {
        return this.parameter(
          parent,
          ts.findAncestor(parent, (n) => ts.isBlock(n) || ts.isSourceFile(n) || ts.isFunctionLike(n))!,
          key.text,
        );
      }
    }
    this.skip(`it is used as a value (${this.where(parent)}: ${parent.getText().slice(0, 40)})`);
  }

  /** Whether the path is the value of a `bind` attribute, which reads it and assigns to it. */
  private bound(path: ts.Expression): boolean {
    let node: ts.Node = path;
    while (ts.isParenthesizedExpression(node.parent) || ts.isNonNullExpression(node.parent)) node = node.parent;
    const parent = node.parent;
    if (ts.isJsxExpression(parent)) return ts.isJsxAttribute(parent.parent) && parent.parent.name.getText() === "bind";
    if (!ts.isTemplateSpan(parent)) return false;
    const template = parent.parent;
    const before =
      parent === template.templateSpans[0] ? template.head : template.templateSpans[template.templateSpans.indexOf(parent) - 1].literal;
    return ts.isTaggedTemplateExpression(template.parent) && /\sbind=["']?$/.test(before.text);
  }

  /** `vm.member`, or `vm["member"]`: a read, a write, or a call. */
  private access(access: ts.PropertyAccessExpression | ts.ElementAccessExpression, member: string) {
    const parent = access.parent;
    if (this.bound(access)) {
      this.written.add(member);
      return void this.read.add(member);
    }
    if (ts.isDeleteExpression(parent)) return void this.written.add(member);
    const written =
      (ts.isBinaryExpression(parent) && parent.left === access && ASSIGNMENT(parent.operatorToken.kind)) ||
      ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
        (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken));
    if (written) {
      this.written.add(member);
      // Only a plain assignment is a write and nothing more: `x += 1` and `x++` read it first.
      if (!ts.isBinaryExpression(parent) || parent.operatorToken.kind !== ts.SyntaxKind.EqualsToken) this.read.add(member);
    } else if (ts.isCallExpression(parent) && parent.expression === access) this.called.add(member);
    else this.read.add(member);
  }

  /** `f(vm)`: read what `f` does with its parameter, or take the type it declares for it. */
  private handOver(call: ts.CallExpression | ts.NewExpression, index: number, key?: string) {
    const signature = this.checker.getResolvedSignature(call)!;
    const declaration = this.implementation(signature.declaration as ts.FunctionLikeDeclaration | undefined);
    const param = declaration?.parameters[index];
    if (param && !param.dotDotDotToken && declaration!.body) {
      this.parameter(param, declaration!.body, key);
      // `constructor(private readonly vm: VM) {}`: the class keeps it, and its other members use it.
      if (key === undefined && ts.isConstructorDeclaration(declaration!) && ts.isParameterPropertyDeclaration(param, declaration)) {
        const property = this.checker.getSymbolsOfParameterPropertyDeclaration(param, (param.name as ts.Identifier).text)[1];
        this.followField(property, (param.name as ts.Identifier).text, declaration.parent);
      }
      return;
    }
    if (declaration?.body) {
      return this.skip(
        `it is handed to ${call.expression.getText()} through a rest parameter, or past its parameters (${this.where(call)})`,
      );
    }
    if (key !== undefined) {
      return this.skip(
        `an object that holds it is handed to ${call.expression.getText()}, whose body cannot be read (${this.where(call)})`,
      );
    }
    const symbol = signature.parameters[index];
    const declared = symbol && this.checker.getTypeOfSymbolAtLocation(symbol, call);
    const type = declared && this.checker.getNonNullableType(declared);
    const names = type ? this.checker.getPropertiesOfType(type).map((p) => p.name) : [];
    // Only a parameter type made of members of the interface (the interface itself, one it extends, a Pick, a subset)
    // says what the callee uses; `Array<string>` or `unknown` that merely shares a name or two does not.
    if (
      names.length === 0 ||
      names.length === this.members.size ||
      (type && this.checker.getIndexInfosOfType(type).length > 0) ||
      !names.every((name) => this.members.has(name))
    ) {
      return this.skip(`it is handed whole to ${call.expression.getText()}, whose body cannot be read (${this.where(call)})`);
    }
    for (const name of names) this.passed.add(name);
  }

  /** The declaration with the body for an overload signature (`function f(a: A): void;`), or the declaration itself. */
  private implementation(declaration: ts.FunctionLikeDeclaration | undefined) {
    if (!declaration || declaration.body) return declaration;
    const candidates: readonly ts.Node[] | undefined = ts.isConstructorDeclaration(declaration)
      ? declaration.parent.members
      : declaration.name && this.checker.getSymbolAtLocation(declaration.name)?.declarations;
    return (
      (candidates?.find((d) => d.kind === declaration.kind && !!(d as ts.FunctionLikeDeclaration).body) as ts.FunctionLikeDeclaration) ??
      declaration
    );
  }
}

/** The entry points of a view: `render(vm, …)`, `rendered(vm, …)` and `connected(vm, …)` of the class and of every view it extends. */
function entries(chain: ClassInfo[]) {
  return chain.flatMap((cls) =>
    cls.node.members.filter(
      (m): m is ts.MethodDeclaration =>
        ts.isMethodDeclaration(m) && !!m.body && ["render", "rendered", "connected"].includes(m.name.getText()),
    ),
  );
}

/**
 * The type argument of the framework base a view extends, through the generic bases it may have
 * (`class Base<V> extends ViewElement<V>`, `class MainView extends Base<MainViewModel>`): a type parameter of a class in
 * the chain is replaced by what the next class down gives it, or by its default. `undefined` when none does (the view
 * is itself generic); a type parameter of an enclosing scope stays as written.
 */
export function baseTypeArgument(chain: ClassInfo[], index: number): ts.TypeNode | undefined {
  let at = chain.findIndex((cls) => cls.frameworkBase);
  let node: ts.TypeNode | undefined = chain[at]?.frameworkBase!.typeArgs[index];
  while (node) {
    const params = chain[at].node.typeParameters;
    const slot: number | undefined =
      ts.isTypeReferenceNode(node) && !node.typeArguments ? params?.findIndex((p) => p.name.text === node!.getText()) : undefined;
    if (slot === undefined || slot < 0) return node;
    const sub = chain[at - 1]?.node.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    // No class below (the view is itself generic), or one that gives nothing and no default: the parameter stays as written.
    if (!sub) return node;
    const given: ts.TypeNode | undefined = sub.typeArguments?.[slot];
    const next: ts.TypeNode | undefined = given ?? params![slot].default;
    if (!next) return node;
    node = next;
    // A default is written in the scope of the class that has it; an argument, in the scope of the one below.
    if (given) at--;
  }
  return undefined;
}

/** Members a mapped type makes (`Readonly<Record<"a", string>>`) have no declarations: the checker's flags say. */
const isReadonly = (symbol: ts.Symbol, declarations: readonly ts.Declaration[]) => {
  const flags = (ts as unknown as { getCheckFlags(s: ts.Symbol): number }).getCheckFlags(symbol);
  // A mapped member says so itself (`-readonly` over a readonly one); anything else is as it was declared.
  if (flags & MAPPED_CHECK_FLAG) return !!(flags & READONLY_CHECK_FLAG);
  return declarations.some(
    (d) =>
      !!(ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Readonly) ||
      (ts.isGetAccessorDeclaration(d) && !declarations.some(ts.isSetAccessorDeclaration)),
  );
};

/** What each view does with its ViewModel, and the build errors for an interface that holds more than that. */
export function analyzeViewModelUse(
  context: Context,
  components: ComponentInfo[],
  chainOf: (component: ComponentInfo) => ClassInfo[],
): { uses: ViewModelUse[]; errors: string[]; events: string[] } {
  const { checker, rel } = context;
  const uses: ViewModelUse[] = [];
  const errors: string[] = [];
  const events = new Set<string>();
  for (const view of components) {
    if (view.kind !== "view") continue;
    const chain = chainOf(view);
    // Resolved through the generic bases a view may have. Skipped, without a note, only where the analysis already fails the
    // build ("must name its ViewModel interface": an inline type) or there is nothing to check (`any`, a type parameter of
    // an enclosing function); a type alias or intersection is checked like an interface.
    const typeNode = baseTypeArgument(chain, 0);
    if (!typeNode || !ts.isTypeReferenceNode(typeNode)) continue;
    const type = checker.getTypeFromTypeNode(typeNode);
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.TypeParameter)) continue;
    const members: ViewModelUse["members"] = {};
    for (const prop of checker.getPropertiesOfType(type)) {
      const declarations = prop.declarations ?? [];
      const method = declarations.some((d) => ts.isMethodSignature(d) || ts.isMethodDeclaration(d));
      members[prop.name] = { kind: method ? "method" : "property", readonly: isReadonly(prop, declarations) };
      // A ViewModel never receives an event: its methods take the values the view reads off it (BLD-15).
      const at = declarations[0] ?? typeNode;
      const callable = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(prop, at));
      for (const signature of (callable.isUnion() ? callable.types : [callable]).flatMap((t) => t.getCallSignatures())) {
        for (const param of signature.parameters) {
          if (!isEventType(checker, checker.getTypeOfSymbolAtLocation(param, at))) continue;
          const { line } = at.getSourceFile().getLineAndCharacterOfPosition(at.getStart());
          events.add(
            `${typeNode.getText()}.${prop.name} takes an event as its parameter ${param.name} (${rel(at.getSourceFile().fileName)}:${line + 1}). An event is the view's: a ViewModel method takes the values the view reads off it, and a view method passed by path unpacks the event (BLD-15).`,
          );
        }
      }
    }
    const follower = new Follower(checker, new Set(Object.keys(members)), rel);
    for (const entry of entries(chain)) {
      const param = entry.parameters[0];
      if (param) follower.parameter(param, entry.body!);
    }
    for (const cls of chain) follower.held(cls.node);

    const names = Object.keys(members);
    const used = (name: string) => [follower.read, follower.written, follower.called, follower.passed].some((s) => s.has(name));
    const unused = follower.escaped ? [] : names.filter((n) => !used(n));
    const mutableButOnlyRead = follower.escaped
      ? []
      : names.filter(
          (n) =>
            members[n].kind === "property" &&
            !members[n].readonly &&
            follower.read.has(n) &&
            !follower.written.has(n) &&
            !follower.passed.has(n),
        );
    const viewModel = typeNode.getText();
    const where = `${view.cls.name} (${rel(view.cls.file)})`;
    if (follower.escaped) {
      errors.push(
        `The whole ${viewModel} gets away from ${where}: ${follower.escaped}. A view hands on only the members it means to (a value, a function, a narrower interface the callee declares, or a child element with its own props), so that the build can check what it uses (VW-13).`,
      );
    }
    for (const n of unused)
      errors.push(`${viewModel}.${n} is never used by ${where}. A ViewModel interface holds only what its view uses: remove it.`);
    for (const n of mutableButOnlyRead) {
      errors.push(`${viewModel}.${n} is only read by ${where}. Declare it readonly, or assign it in the view.`);
    }
    uses.push({
      view,
      viewModel,
      members,
      read: sorted(follower.read),
      written: sorted(follower.written),
      called: sorted(follower.called),
      passed: sorted(follower.passed),
      unused,
      mutableButOnlyRead,
      ...(follower.escaped ? { escaped: follower.escaped } : {}),
    });
  }
  return { uses, errors, events: [...events] };
}
