/**
 * Which stories draw which view or UI element, for the graph page's details. The story files are read as syntax (no
 * type check), so the host's own stories (a different shape from the framework's, found by their own glob) are read the
 * same way as the framework's. A story draws an element when its code (and the file's helpers it calls) either
 *   - names the element's class (`component: TodoList`, `new TodoList()`, `TodoList.tag`), or
 *   - writes its tag in a template (`<x-todo-list`) or in `document.createElement("x-todo-list")`.
 * What it does not see: an element drawn only by another element the story draws (the graph's `renders` edges say
 * that), a tag assembled at run time, and an element a story reaches through an imported helper in another file.
 */
import ts from "typescript";
import { globSync, readFileSync } from "node:fs";
import { dirname, relative, sep } from "node:path";
import { filePath } from "./paths.ts";
import type { GraphStory } from "../graph.ts";

/** What the host says of a story: where its file is (relative to the root), its canvas title and its name (the export),
 * and whether its module names a `component` (the framework's gallery shows only those). */
export interface StoryRef {
  file: string;
  title: string;
  name: string;
  component: boolean;
}

/** What the graph needs of an element: its token and tag, and the file and name of its class. */
export interface Drawable {
  token: string;
  tag: string;
  name: string;
  file: string;
}

const TAG = "[a-z][a-z0-9]*(?:-[a-z0-9]+)+";

function literal(node: ts.Node | undefined): string | null {
  return node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
}

/** An object literal under the casts a declaration may wear (`{…} satisfies Meta`, `{…} as const`). */
function objectOf(node: ts.Expression | undefined): ts.ObjectLiteralExpression | null {
  let e = node;
  while (e && (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e))) e = e.expression;
  return e && ts.isObjectLiteralExpression(e) ? e : null;
}

function property(object: ts.ObjectLiteralExpression | null, name: string): ts.Node | undefined {
  if (!object) return undefined;
  for (const p of object.properties) {
    if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === name) return p.initializer;
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) return p.name;
  }
  return undefined;
}

interface Parsed {
  title: string;
  component: boolean;
  /** The names of the stories, with what each draws. */
  stories: Map<string, Set<string>>;
}

/** Resolve an import to the component classes it can name. */
function drawn(imports: Map<string, { spec: string; name: string }>, file: string, byName: Map<string, Drawable[]>, local: string) {
  const imported = imports.get(local);
  if (!imported) return null;
  const candidates = byName.get(imported.name) ?? [];
  if (imported.spec.startsWith(".")) {
    const base = filePath(dirname(file), imported.spec).replace(/\.ts$/, "");
    const hit = candidates.find((c) => c.file.replace(/\.ts$/, "") === base);
    if (hit) return hit;
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function parse(file: string, text: string, drawables: Drawable[]): Parsed | null {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const byName = new Map<string, Drawable[]>();
  // A tag two apps define is the one nearest the story (the longest shared path).
  const near = (a: string, b: string) => {
    const x = a.split("/");
    const y = b.split("/");
    let i = 0;
    while (i < x.length && x[i] === y[i]) i++;
    return i;
  };
  const byTag = {
    get: (tag: string): Drawable | undefined =>
      drawables.filter((d) => d.tag === tag).sort((p, q) => near(q.file, file) - near(p.file, file))[0],
  };
  for (const d of drawables) byName.set(d.name, [...(byName.get(d.name) ?? []), d]);

  const imports = new Map<string, { spec: string; name: string }>();
  const top = new Map<string, ts.Node>();
  const exported: [string, ts.Node][] = [];
  let meta: ts.Node | undefined;
  for (const st of source.statements) {
    if (ts.isImportDeclaration(st) && st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings)) {
      for (const el of st.importClause.namedBindings.elements) {
        // A type import draws nothing.
        if (st.importClause.isTypeOnly || el.isTypeOnly) continue;
        imports.set(el.name.text, { spec: (st.moduleSpecifier as ts.StringLiteral).text, name: (el.propertyName ?? el.name).text });
      }
    } else if (ts.isVariableStatement(st)) {
      const isExport = st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        top.set(d.name.text, d.initializer);
        // A story is an object, or what a helper makes of one (`story({ … })`): not a number or a string a module exports.
        if (isExport && (objectOf(d.initializer) || ts.isCallExpression(d.initializer))) exported.push([d.name.text, d.initializer]);
      }
    } else if (ts.isFunctionDeclaration(st) && st.name) top.set(st.name.text, st);
    else if (ts.isExportAssignment(st)) meta = st.expression;
  }
  // `export default meta`: the declaration it names is the meta, not a story.
  const metaName = meta && ts.isIdentifier(meta) ? meta.text : null;
  if (meta && ts.isIdentifier(meta)) meta = top.get(meta.text);
  const metaObject = objectOf(meta as ts.Expression | undefined);
  const title = literal(property(metaObject, "title"));
  if (!metaObject || !title) return null;

  /** What the code under `node` draws, following the file's own helpers. */
  const walk = (node: ts.Node, found: Set<string>, seen: Set<string>) => {
    const visit = (n: ts.Node) => {
      if (ts.isIdentifier(n)) {
        // A class named as a type (`as ChildElement`) draws nothing; a JSX tag written as a tag name does.
        if (!ts.isTypeNode(n.parent)) {
          const hit = drawn(imports, file, byName, n.text) ?? byTag.get(n.text);
          if (hit) found.add(hit.token);
        }
        const helper = top.get(n.text);
        if (helper && !seen.has(n.text)) {
          seen.add(n.text);
          visit(helper);
        }
        return;
      }
      if (ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
        for (const m of n.text.matchAll(new RegExp(`<(${TAG})`, "g"))) {
          const d = byTag.get(m[1]);
          if (d) found.add(d.token);
        }
      } else if (ts.isCallExpression(n) && /(^|\.)createElement$/.test(n.expression.getText())) {
        const d = byTag.get(literal(n.arguments[0]) ?? "");
        if (d) found.add(d.token);
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
  };

  const shared = new Set<string>();
  const component = property(metaObject, "component");
  if (component) walk(component, shared, new Set());
  const stories = new Map<string, Set<string>>();
  for (const [name, init] of exported) {
    if (name === metaName) continue;
    const found = new Set(shared);
    walk(init, found, new Set([name]));
    stories.set(name, found);
  }
  return { title, component: !!component, stories };
}

/**
 * The stories that draw each element, by the element's token. `files` are the stories' files, absolute, or a glob under
 * `root`; `url` is the host's address for a story (null for one it does not show). Stories of a file come in the file's
 * order of export.
 */
export function storyLinks(
  root: string,
  files: string | string[],
  url: (story: StoryRef) => string | null,
  drawables: Drawable[],
): Map<string, GraphStory[]> {
  const out = new Map<string, GraphStory[]>();
  const paths = (typeof files === "string" ? globSync(files, { cwd: root }).map((f) => filePath(root, f)) : [...files])
    .filter((f) => /\.tsx?$/.test(f) && !f.includes("/node_modules/"))
    .sort();
  for (const file of paths) {
    const parsed = parse(file, readFileSync(file, "utf8"), drawables);
    if (!parsed) continue;
    for (const [name, tokens] of parsed.stories) {
      const href = url({ file: relative(root, file).split(sep).join("/"), title: parsed.title, name, component: parsed.component });
      if (href === null) continue;
      for (const token of tokens) out.set(token, [...(out.get(token) ?? []), { title: parsed.title, name, url: href }]);
    }
  }
  return out;
}
