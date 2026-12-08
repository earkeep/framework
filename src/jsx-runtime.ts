/**
 * JSX without the plugin: `jsxImportSource: "@earkeep/framework"` makes the compiler call these for a `.tsx` file
 * the Vite plugin did not compile (a package from `node_modules`, a test run without the plugin). Each call
 * builds the strings an `html` template of the same shape would have, so the result is the same template, prepared
 * in the browser on first use (TPL-19): every value is passed as it is, not as a thunk, and a component re-renders
 * as a whole on any change it read.
 */

import { metaOf } from "./element.ts";
import { bindingName, JsxError, VOID } from "./jsx_names.ts";
import { html, type Template } from "./template.ts";

export type { JSX } from "./jsx.ts";

/** The strings of each shape, kept so one shape is one template: `html` prepares a template once per strings array. */
const shapes = new Map<string, TemplateStringsArray>();

function strings(key: string, build: () => string[]): TemplateStringsArray {
  let found = shapes.get(key);
  if (!found) {
    const list = build();
    shapes.set(key, (found = Object.assign(list, { raw: list })));
  }
  return found;
}

/** `<>…</>`: what the compiler passes as the type of a fragment. */
export const Fragment: unique symbol = Symbol("earkeep.fragment") as never;

function make(type: unknown, props: Record<string, unknown>, many: boolean): Template {
  const { children, ...attrs } = props;
  const kids = children === undefined ? [] : many ? (children as unknown[]) : [children];
  if (type === Fragment)
    return html(
      strings(`<>${kids.length}`, () => new Array<string>(kids.length + 1).fill("")),
      ...kids,
    );
  const meta = typeof type === "string" ? undefined : metaOf(type);
  const tag = typeof type === "string" ? type : meta?.tag;
  if (!tag)
    throw new JsxError(`${String(type)} is not an element: it must be a tag name or a class that extends ViewElement or UIElement.`);
  if (VOID.has(tag) && kids.length) throw new JsxError(`<${tag}> is a void element and takes no children.`);
  const declared = meta ? new Set(Object.keys(meta.props)) : null;
  const names = Object.keys(attrs).map((name) => bindingName(tag, name, declared));
  const key = `${tag} ${names.join(" ")} ${kids.length}`;
  const parts = strings(key, () => {
    const out: string[] = [];
    let text = `<${tag}`;
    for (const name of names) {
      out.push(`${text} ${name}=`);
      text = "";
    }
    text += ">";
    for (let i = 0; i < kids.length; i++) {
      out.push(text);
      text = "";
    }
    out.push(text + (VOID.has(tag) ? "" : `</${tag}>`));
    return out;
  });
  return html(parts, ...Object.values(attrs), ...kids);
}

/** A JSX element with at most one child (an array child is one child: a list). */
export function jsx(type: unknown, props: Record<string, unknown>, _key?: unknown): Template {
  return make(type, props, false);
}

/** A JSX element with several children, held in `props.children`. */
export function jsxs(type: unknown, props: Record<string, unknown>, _key?: unknown): Template {
  return make(type, props, true);
}
