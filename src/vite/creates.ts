/** What code makes, mounts or starts: the `creates` edges and the entry marks of the graph (`src/vite/graph.ts`).
 *
 * A template says what a view draws, and a container says what it provides, but an element can also be made by code
 * (`document.createElement("x-foo")`, `new FooElement()`, `provide(el, FooView, vm)`), and a service by `new Foo()`
 * inside another class. This module follows those uses. The code is cut into units: each top-level class, function or
 * statement of a file. A unit makes what its own code makes, and what the units it refers to make (a helper function
 * that opens a dialog, called from a ViewModel, is the ViewModel's way of opening it), except across a class that is a
 * node itself: that class has its own edges. The units of an entry module (a script an HTML page loads) make the
 * entries, and so do the tags in that HTML page. */
import ts from "typescript";

export interface Creations {
  /** For a node's token, the tokens of the nodes its code makes or mounts. */
  creates: Map<string, Set<string>>;
  /** For a node's token, the file (an HTML page or an entry module) that puts it in the page when the app starts. */
  entries: Map<string, string>;
}

export interface CreationsInput {
  program: ts.Program;
  checker: ts.TypeChecker;
  /** Which source files to read. */
  readable: (file: string) => boolean;
  /** The token of a class that is a node (an element or a service), null for any other class. */
  nodeOf: (decl: ts.ClassDeclaration) => string | null;
  /** The token of the element with a tag, as a file would draw it. */
  tagToken: (tag: string, file: string) => string | null;
  /** Whether an expression names the framework's `html`. */
  isHtml: (id: ts.Node) => boolean;
  /** The entry modules (each with its path in the report), and the HTML pages' tags with the page each is in. */
  entryFiles: Map<string, string>;
  entryTags: { tag: string; file: string }[];
  rel: (file: string) => string;
}

interface Unit {
  /** The token of the node the unit is the class of. */
  owner: string | null;
  file: string;
  direct: Set<string>;
  refs: Set<ts.Node>;
}

const TAG = /<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g;
const isFunctionLike = (d: ts.Node) =>
  ts.isFunctionDeclaration(d) ||
  ts.isArrowFunction(d) ||
  ts.isFunctionExpression(d) ||
  ts.isMethodDeclaration(d) ||
  ts.isClassDeclaration(d);
/** A name that declares something (or keys a property) rather than refers to it. */
const declares = (id: ts.Identifier) => {
  const parent = id.parent as { name?: ts.Node };
  return parent.name === id && !ts.isPropertyAccessExpression(id.parent);
};

export function analyzeCreations(input: CreationsInput): Creations {
  const { checker } = input;
  const units = new Map<ts.Node, Unit>();
  const byFile = new Map<string, ts.Node[]>();
  for (const source of input.program.getSourceFiles()) {
    if (!input.readable(source.fileName)) continue;
    const keys: ts.Node[] = [];
    byFile.set(source.fileName, keys);
    for (const st of source.statements) {
      if (ts.isImportDeclaration(st) || ts.isExportDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st))
        continue;
      // Each declarator of `export const a = …, b = …` is a unit of its own.
      for (const key of ts.isVariableStatement(st) ? st.declarationList.declarations : [st]) {
        units.set(key, {
          owner: ts.isClassDeclaration(key) ? input.nodeOf(key) : null,
          file: source.fileName,
          direct: new Set(),
          refs: new Set(),
        });
        keys.push(key);
      }
    }
  }
  /** The unit (a top-level statement, or one declarator of a top-level `const`) a node is in, when its file is read. */
  const unitOf = (node: ts.Node): ts.Node | undefined => {
    let n = node;
    while (n.parent && !ts.isSourceFile(n.parent) && !(ts.isVariableDeclaration(n) && ts.isSourceFile(n.parent.parent.parent)))
      n = n.parent;
    return units.has(n) ? n : undefined;
  };
  /** The function or class the value of an expression is. */
  const declarationOf = (node: ts.Node): ts.Node | undefined =>
    checker.getTypeAtLocation(node).getSymbol()?.declarations?.find(isFunctionLike);
  const isClassValue = (node: ts.Node) => checker.getTypeAtLocation(node).getConstructSignatures().length > 0;
  const takesConstructor = (type: ts.Type): boolean =>
    type.getConstructSignatures().length > 0 || (type.isUnion() && type.types.some(takesConstructor));
  /** Whether the code of `node` has a `new` of the class `token` names. */
  const makes = (node: ts.Node, token: string): boolean =>
    (ts.isNewExpression(node) && classToken(node.expression) === token) ||
    !!ts.forEachChild(node, (child) => makes(child, token) || undefined);
  const classToken = (node: ts.Node) => {
    const decl = declarationOf(node);
    return decl && ts.isClassDeclaration(decl) ? input.nodeOf(decl) : null;
  };

  for (const [key, unit] of units) {
    const add = (token: string | null) => token && unit.direct.add(token);
    const visit = (node: ts.Node): void => {
      // Types, imports and what a class extends make nothing.
      if (ts.isTypeNode(node) || ts.isHeritageClause(node)) return;
      if (ts.isNewExpression(node)) add(classToken(node.expression));
      else if (ts.isCallExpression(node)) {
        const first = node.arguments[0];
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "createElement" &&
          first &&
          ts.isStringLiteralLike(first)
        ) {
          add(input.tagToken(first.text, unit.file));
        }
        // A class handed to a parameter that takes a constructor (`provide(el, FooView, vm)`, a mount helper) is mounted by it.
        const params = checker.getResolvedSignature(node)!.parameters;
        node.arguments.forEach((arg, i) => {
          const param = params[i];
          if (ts.isIdentifier(arg) && param && takesConstructor(checker.getTypeOfSymbolAtLocation(param, node)) && isClassValue(arg)) {
            add(classToken(arg));
          }
        });
      } else if (ts.isTaggedTemplateExpression(node) && input.isHtml(node.tag)) {
        for (const m of node.template.getText().matchAll(TAG)) add(input.tagToken(m[1], unit.file));
      } else if (ts.isIdentifier(node) && !declares(node)) {
        // Whatever function or class the name stands for: its units are this one's too, unless it is a node, whose
        // own edges say what it makes.
        const decl = declarationOf(node);
        const target = decl && unitOf(decl);
        if (target && target !== key) {
          if (!units.get(target)!.owner) unit.refs.add(target);
          // A static method that returns a new instance of its own class (`static of(doc) { return new Self(doc) }`) makes it.
          else if (ts.isMethodDeclaration(decl) && ts.getModifiers(decl)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) {
            if (makes(decl, units.get(target)!.owner!)) unit.direct.add(units.get(target)!.owner!);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(key);
  }

  const made = new Map<ts.Node, Set<string>>([...units].map(([k, u]) => [k, new Set(u.direct)]));
  for (let changed = true; changed;) {
    changed = false;
    for (const [key, unit] of units) {
      const mine = made.get(key)!;
      for (const ref of unit.refs)
        for (const token of made.get(ref)!)
          if (!mine.has(token)) {
            mine.add(token);
            changed = true;
          }
    }
  }

  const creates = new Map<string, Set<string>>();
  for (const [key, unit] of units) {
    const tokens = [...made.get(key)!].filter((t) => t !== unit.owner);
    if (unit.owner && tokens.length) creates.set(unit.owner, new Set([...(creates.get(unit.owner) ?? []), ...tokens]));
  }
  const entries = new Map<string, string>();
  for (const { tag, file } of input.entryTags) {
    const token = input.tagToken(tag, file);
    if (token) entries.set(token, input.rel(file));
  }
  for (const [file, rel] of input.entryFiles)
    for (const key of byFile.get(file) ?? []) for (const token of made.get(key)!) if (!entries.has(token)) entries.set(token, rel);
  return { creates, entries };
}
