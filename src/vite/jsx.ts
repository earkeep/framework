/**
 * JSX as a second syntax for templates: a JSX tree is lowered to the static strings and the expressions an `html`
 * template would have had, so the same scanner, planner and compiler prepare it and everything after is shared.
 * Written against the TypeScript tree; the plugin (index.ts) does the rewriting.
 */

import ts from "typescript";
import { attributeValue, bindingName, JsxError, jsxText, VOID } from "../jsx_names.ts";

/** What the lowering asks of the project. */
export interface JsxContext {
  /** The component class a tag expression (`<ButtonElement>`) names: its element tag and the props it declares. */
  component(tag: ts.JsxTagNameExpression): { tag: string; props: ReadonlySet<string> } | null;
  /** The props the component with this element tag declares, null for a tag that is none. */
  declared(tag: string): ReadonlySet<string> | null;
  /** The tag expressions of the classes found, which the module must keep importing: its code no longer names them. */
  used: Set<string>;
}

export interface Lowered {
  /** The static strings of the template: one more than there are expressions. */
  strings: string[];
  /** The values, in the order they sit in the markup. */
  expressions: ts.Expression[];
}

export type JsxNode = ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment;

export const isJsx = (n: ts.Node): n is JsxNode => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n);

/** Where an error is: the node it concerns. */
export class JsxNodeError extends JsxError {
  node: ts.Node;
  constructor(message: string, node: ts.Node) {
    super(message);
    this.node = node;
  }
}

/** The markup a JSX tree stands for. */
export function lowerJsx(root: JsxNode, ctx: JsxContext): Lowered {
  const strings: string[] = [];
  const expressions: ts.Expression[] = [];
  let out = "";
  const hole = (e: ts.Expression) => {
    strings.push(out);
    out = "";
    expressions.push(e);
  };

  const tagOf = (name: ts.JsxTagNameExpression): { tag: string; declared: ReadonlySet<string> | null } => {
    if (ts.isJsxNamespacedName(name)) return { tag: `${name.namespace.text}:${name.name.text}`, declared: null };
    if (ts.isIdentifier(name) && /^[a-z]|-/.test(name.text)) return { tag: name.text, declared: ctx.declared(name.text) };
    const component = ctx.component(name);
    if (!component)
      throw new JsxNodeError(
        `<${name.getText()}> is not an element of the project: it must be a class that extends ViewElement or UIElement.`,
        name,
      );
    return { tag: component.tag, declared: component.props };
  };

  const attributes = (tag: string, declared: ReadonlySet<string> | null, props: ts.JsxAttributes) => {
    for (const attr of props.properties) {
      if (ts.isJsxSpreadAttribute(attr)) {
        out += " ";
        hole(attr.expression);
        continue;
      }
      const name = ts.isJsxNamespacedName(attr.name) ? `${attr.name.namespace.text}:${attr.name.name.text}` : attr.name.text;
      const init = attr.initializer;
      const namespaced = name.includes(":") && !name.startsWith("attr:");
      const written = name.startsWith("attr:") ? name.slice(5) : name;
      // Markup names are read lower-case by the parser, while an element observes the kebab case of a prop's name.
      const markup = declared?.has(written) ? written.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`) : written;
      if (!init) {
        if (namespaced || /^on[A-Z]/.test(name)) throw new JsxNodeError(`${name} needs a value: ${name}={…}.`, attr);
        out += ` ${markup}`;
      } else if (ts.isStringLiteral(init) && !namespaced && !/^on[A-Z]/.test(name)) {
        out += ` ${markup}="${attributeValue(init.text)}"`;
      } else {
        const value = ts.isJsxExpression(init) ? init.expression : init;
        if (!value) throw new JsxNodeError(`${name}={} has no expression.`, attr);
        try {
          out += ` ${bindingName(tag, name, declared)}=`;
        } catch (e) {
          throw new JsxNodeError((e as Error).message, attr);
        }
        hole(value);
      }
    }
  };

  const children = (kids: readonly ts.JsxChild[]) => {
    for (const child of kids) {
      if (ts.isJsxText(child)) out += jsxText(child.text);
      else if (ts.isJsxExpression(child)) {
        if (child.expression) hole(child.expression);
      } else element(child);
    }
  };

  const element = (node: JsxNode) => {
    if (ts.isJsxFragment(node)) return children(node.children);
    const opening = ts.isJsxElement(node) ? node.openingElement : node;
    const { tag, declared } = tagOf(opening.tagName);
    out += `<${tag}`;
    attributes(tag, declared, opening.attributes);
    out += ">";
    const kids = ts.isJsxElement(node) ? node.children : [];
    if (VOID.has(tag)) {
      if (kids.some((c) => (ts.isJsxText(c) ? jsxText(c.text) : !ts.isJsxExpression(c) || c.expression)))
        throw new JsxNodeError(`<${tag}> is a void element and takes no children.`, node);
      return;
    }
    children(kids);
    out += `</${tag}>`;
  };

  element(root);
  strings.push(out);
  return { strings, expressions };
}
