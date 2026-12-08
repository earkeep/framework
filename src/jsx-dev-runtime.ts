/** The development entry of the JSX runtime: the compiler's `jsxDEV` calls the same functions. */

import type { Template } from "./template.ts";
import { jsx, jsxs } from "./jsx-runtime.ts";

export { Fragment } from "./jsx-runtime.ts";
export type { JSX } from "./jsx.ts";

export function jsxDEV(type: unknown, props: Record<string, unknown>, key: unknown, isStatic: boolean): Template {
  return (isStatic ? jsxs : jsx)(type, props, key);
}
