/**
 * Method handlers that keep their object: `@click=${this.save}` and `@click=${vm.save}` call the method with
 * the object it was read from as `this`. A function read off an object has lost it, so the compiler rewrites
 * the expression, at the event, into a call that still has it. Written against the TypeScript tree, not the
 * template, so another front end (JSX) can ask the same question of its own handler expressions.
 */

import ts from "typescript";

/** What an event expression is rewritten around. */
export interface BoundHandler {
  /** The object the method is read from, which becomes `this`. */
  receiver: ts.Expression;
}

/** A name or a path of names: reading it twice costs nothing and has no effect. */
function isPath(e: ts.Expression): boolean {
  return (
    ts.isIdentifier(e) ||
    e.kind === ts.SyntaxKind.ThisKeyword ||
    ts.isStringLiteral(e) ||
    ts.isNumericLiteral(e) ||
    ((ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) &&
      isPath(e.expression) &&
      (ts.isPropertyAccessExpression(e) || isPath(e.argumentExpression))) ||
    (ts.isNonNullExpression(e) && isPath(e.expression))
  );
}

/** The receiver of `a.b`, `a?.b`, `a[k]` or `a.#b`, when `a` and `k` are plain paths; null for any other expression,
 * which is passed as it is. */
export function boundHandler(e: ts.Expression): BoundHandler | null {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (!ts.isPropertyAccessExpression(e) && !ts.isElementAccessExpression(e)) return null;
  return isPath(e) ? { receiver: e.expression } : null;
}
