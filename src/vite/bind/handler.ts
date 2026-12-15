/**
 * Method handlers that keep their object: `@click=${this.save}` and `@click=${vm.save}` call the method with
 * the object it was read from as `this`. A function read off an object has lost it, so the compiler rewrites
 * the expression, at the event, into a call that still has it. Written against the TypeScript tree, not the
 * template, so another front end (JSX) can ask the same question of its own handler expressions.
 */

import ts from "typescript";

/** What an event expression is rewritten around. */
export interface BoundHandler {
  /** The path as source text, read safely (every step `?.`, as if a missing object were `undefined`). */
  handler: string;
  /** The object the method is read from, as source text read the same way: it becomes `this`. */
  receiver: string;
}

/** `a`, `(a)`, `a!` and `a as T` stand for `a`. */
export function unwrap(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e))
    e = e.expression;
  return e;
}

/** The source text of a name or a path of names, every step a `?.`; null for anything else (a call, an
 * assignment...), since reading a path twice must cost nothing and have no effect. */
function safeText(e: ts.Expression, source: ts.SourceFile): string | null {
  e = unwrap(e);
  if (ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword || ts.isStringLiteral(e) || ts.isNumericLiteral(e))
    return e.getText(source);
  if (ts.isPropertyAccessExpression(e)) {
    const object = safeText(e.expression, source);
    return object === null ? null : `${object}?.${e.name.getText(source)}`;
  }
  if (ts.isElementAccessExpression(e)) {
    const object = safeText(e.expression, source);
    const key = safeText(e.argumentExpression, source);
    return object === null || key === null ? null : `${object}?.[${key}]`;
  }
  return null;
}

/** The handler and receiver of `a.b`, `a?.b`, `a[k]`, `a.#b`, `a.b!` or `a.b as T`, when `a` and `k` are plain paths;
 * null for any other expression, which is passed as it is. */
export function boundHandler(e: ts.Expression, source: ts.SourceFile): BoundHandler | null {
  e = unwrap(e);
  if (!ts.isPropertyAccessExpression(e) && !ts.isElementAccessExpression(e)) return null;
  const handler = safeText(e, source);
  const receiver = safeText(e.expression, source);
  return handler === null || receiver === null ? null : { handler, receiver };
}

/** Whether `type` is the DOM's `Event` or a kind of it (`KeyboardEvent`, `CustomEvent<T>`, an intersection or a union with
 * one): found by the names it extends, so no `Event` type has to be looked up in the program. */
export function isEventType(checker: ts.TypeChecker, type: ts.Type): boolean {
  if (type.isUnionOrIntersection()) return type.types.some((t) => isEventType(checker, t));
  // `T extends Event`: a parameter that takes whatever event it is given.
  if (type.flags & ts.TypeFlags.TypeParameter) {
    const constraint = checker.getBaseConstraintOfType(type);
    return !!constraint && constraint !== type && isEventType(checker, constraint);
  }
  const symbol = type.getSymbol();
  if (symbol?.name === "Event" && symbol.declarations?.some((d) => /[\\/]typescript[\\/]lib[\\/]lib\./.test(d.getSourceFile().fileName)))
    return true;
  const target = ((type as ts.TypeReference).target ?? type) as ts.InterfaceType;
  // Only a class or an interface has base types; asking any other object type fails.
  if (!(target.objectFlags & ts.ObjectFlags.ClassOrInterface)) return false;
  return checker.getBaseTypes(target).some((base) => isEventType(checker, base));
}
