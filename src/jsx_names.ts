/**
 * What a JSX attribute becomes in the template syntax: one table for the Vite plugin, which lowers JSX to the
 * same plan an `html` template has, and for `jsx-runtime`, which builds the same strings at run time. DOM-free.
 */

/** Elements with no end tag and no children. */
export const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/** Attributes that are there or not: `disabled={x}` toggles the attribute (`?disabled`) instead of writing "false". */
export const BOOLEAN_ATTRS = new Set([
  "allowfullscreen",
  "async",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "default",
  "defer",
  "disabled",
  "formnovalidate",
  "hidden",
  "inert",
  "ismap",
  "itemscope",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "selected",
]);

/** Properties the user changes, which a binding compares against the element, not against the last render (TPL-3). */
const LIVE = new Set(["value", "checked", "selected"]);
const LIVE_TAGS = new Set(["input", "textarea", "select", "option"]);

export class JsxError extends Error {}

/** The event `onClick` listens to, `click`; "" for any other name. */
function eventOf(name: string): string {
  return /^on[A-Z]/.test(name) ? name.slice(2).toLowerCase() : "";
}

/**
 * The template-syntax name a JSX attribute written `name` is bound as, for a value that is an expression:
 * `onClick` is `@click`; `prop:x`, `attr:x`, `bool:x` and `on:x` say what they are; `document:onKeyDown` and
 * `window:onResize` listen on the document or window; otherwise a prop the component declares is `.name`, the
 * live `value`, `checked` and `selected` of a form control are `.name`, a boolean attribute is `?name`, and
 * anything else is the attribute `name`.
 */
export function bindingName(tag: string, name: string, declared: ReadonlySet<string> | null): string {
  const colon = name.indexOf(":");
  if (colon > 0) {
    const ns = name.slice(0, colon);
    const local = name.slice(colon + 1);
    if (ns === "prop") return `.${local}`;
    if (ns === "attr") return local;
    if (ns === "bool") return `?${local}`;
    if (ns === "on") return `@${local}`;
    const event = eventOf(local);
    if ((ns === "document" || ns === "window") && event) return `@${ns}:${event}`;
    throw new JsxError(`<${tag} ${name}=…>: "${ns}:" is none of prop:, attr:, bool:, on:, document:on… and window:on….`);
  }
  const event = eventOf(name);
  if (event) return `@${event}`;
  if (declared?.has(name)) return `.${name}`;
  if (LIVE.has(name) && LIVE_TAGS.has(tag)) return `.${name}`;
  if (BOOLEAN_ATTRS.has(name.toLowerCase())) return `?${name}`;
  return name;
}

/** Text between tags, as JSX reads it: lines are trimmed, empty ones dropped, the rest joined by a space. */
export function jsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  let out = "";
  lines.forEach((line, i) => {
    let text = line.replace(/\t/g, " ");
    if (i > 0) text = text.replace(/^ +/, "");
    if (i < lines.length - 1) text = text.replace(/ +$/, "");
    if (text) out += (out ? " " : "") + text;
  });
  return out;
}

/** An attribute value for a double-quoted attribute. Entity references stay: markup and JSX read the same ones. */
export const attributeValue = (raw: string) => raw.replace(/"/g, "&quot;");
