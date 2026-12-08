import ts from "typescript";
import type { ClassInfo, ComponentInfo } from "./analyze.ts";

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
const ASSIGNMENT = (kind: ts.SyntaxKind) => kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

/** Reads the way the code of one view reaches its ViewModel: `render(vm)` and `rendered(vm)` of the class and of the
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
      const index = parent.arguments!.indexOf(node);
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
    const symbol = this.checker.getSymbolAtLocation(access.name)!;
    if (!this.first(symbol, "")) return;
    const name = access.name.text;
    this.walk(ts.findAncestor(access, ts.isClassLike)!, (node) =>
      ts.isPropertyAccessExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ThisKeyword &&
      node.name.text === name &&
      this.checker.getSymbolAtLocation(node.name) === symbol
        ? node
        : undefined,
    );
  }

  /** Every node under `scope` that `refers` says is the ViewModel. */
  private walk(scope: ts.Node, refers: (node: ts.Node) => ts.Expression | undefined, key?: string) {
    const visit = (node: ts.Node) => {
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
      const index = parent.arguments!.indexOf(node);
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
    if (left && ts.isPropertyAccessExpression(left) && left.expression.kind === ts.SyntaxKind.ThisKeyword) return this.field(left);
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
        const index = parent.arguments!.indexOf(node);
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

  /** `vm.member`, or `vm["member"]`: a read, a write, or a call. */
  private access(access: ts.PropertyAccessExpression | ts.ElementAccessExpression, member: string) {
    const parent = access.parent;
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
    const declaration = signature.declaration as ts.FunctionLikeDeclaration | undefined;
    const param = declaration?.parameters[index];
    if (param && !param.dotDotDotToken && declaration!.body) return this.parameter(param, declaration!.body, key);
    if (key !== undefined) {
      return this.skip(
        `an object that holds it is handed to ${call.expression.getText()}, whose body cannot be read (${this.where(call)})`,
      );
    }
    const symbol = signature.parameters[index];
    const type = symbol && this.checker.getTypeOfSymbolAtLocation(symbol, call);
    const names = type ? this.checker.getPropertiesOfType(type).map((p) => p.name) : [];
    const known = names.filter((name) => this.members.has(name));
    if (known.length === 0 || known.length === this.members.size) {
      return this.skip(`it is handed whole to ${call.expression.getText()}, whose body cannot be read (${this.where(call)})`);
    }
    for (const name of known) this.passed.add(name);
  }
}

/** The entry points of a view: `render(vm, …)` and `rendered(vm, …)` of the class and of every view it extends. */
function entries(chain: ClassInfo[]) {
  return chain.flatMap((cls) =>
    cls.node.members.filter(
      (m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && !!m.body && ["render", "rendered"].includes(m.name.getText()),
    ),
  );
}

const isReadonly = (declarations: readonly ts.Declaration[]) =>
  declarations.some(
    (d) =>
      !!(ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Readonly) ||
      (ts.isGetAccessorDeclaration(d) && !declarations.some(ts.isSetAccessorDeclaration)),
  );

/** What each view does with its ViewModel, and the build errors for an interface that holds more than that. */
export function analyzeViewModelUse(
  context: Context,
  components: ComponentInfo[],
  chainOf: (component: ComponentInfo) => ClassInfo[],
): { uses: ViewModelUse[]; errors: string[] } {
  const { checker, rel } = context;
  const uses: ViewModelUse[] = [];
  const errors: string[] = [];
  for (const view of components) {
    if (view.kind !== "view" || !view.vmToken) continue;
    const chain = chainOf(view);
    const typeNode = chain.find((cls) => cls.frameworkBase)!.frameworkBase!.typeArgs[0];
    const type = checker.getTypeFromTypeNode(typeNode);
    const members: ViewModelUse["members"] = {};
    for (const prop of checker.getPropertiesOfType(type)) {
      const declarations = prop.declarations!;
      const method = declarations.some((d) => ts.isMethodSignature(d) || ts.isMethodDeclaration(d));
      members[prop.name] = { kind: method ? "method" : "property", readonly: isReadonly(declarations) };
    }
    const follower = new Follower(checker, new Set(Object.keys(members)), rel);
    for (const entry of entries(chain)) {
      const param = entry.parameters[0];
      if (param) follower.parameter(param, entry.body!);
    }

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
  return { uses, errors };
}
