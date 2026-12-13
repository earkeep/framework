/**
 * What a JSX attribute becomes in the template syntax: one table for the Vite plugin, which lowers JSX to the
 * same plan an `html` template has, and for `jsx-runtime`, which builds the same strings at run time. DOM-free.
 */

import { type ScanError, splitModifiers } from "./scan.ts";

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

export class JsxError extends Error {}

/** `click$prevent$stop` as the template's `click.prevent.stop`: a JSX listener's modifiers follow its event name after a `$`. */
function listener(tag: string, name: string, local: string): string {
  try {
    const { name: event, mods } = splitModifiers(local, "$");
    return [event, ...mods].join(".");
  } catch (e) {
    // splitModifiers throws nothing but a ScanError.
    throw new JsxError(`<${tag} ${name}=…>: ${(e as ScanError).message}`);
  }
}

/** `onClick` was the name of an event once; it is `on:click` now, so the old spelling is refused, not bound as an attribute. */
const OLD_EVENT = /^(?:document:|window:)?on[A-Z]/;

/**
 * The template-syntax name a JSX attribute written `name` is bound as, for a value that is an expression. The
 * namespaces are the sigils: `on:click` is `@click`, `prop:items` is `.items`, `bool:disabled` is `?disabled`;
 * `document:keydown` and `window:resize` are `@document:keydown` and `@window:resize` (a JSX name takes one colon, so
 * the event's target is the namespace, as it is the prefix of the event in a template). A listener's modifiers follow its
 * event after a `$` (`on:click$prevent$stop` is `@click.prevent.stop`) and are checked here. A plain name is the attribute
 * of that name, as it is in a template: the markup lower-cases it, so a prop the component declares is written in
 * the kebab case the element observes.
 */
export function bindingName(tag: string, name: string, declared: ReadonlySet<string> | null): string {
  if (OLD_EVENT.test(name)) {
    const target = /^(document|window):/.exec(name)?.[1];
    const event = name.replace(/^(?:document:|window:)?on/, "").toLowerCase();
    const use = target ? `${target}:${event}` : `on:${event}`;
    throw new JsxError(`<${tag} ${name}=…>: an event is written ${use}={…} (the template's @${target ? use : event}).`);
  }
  const colon = name.indexOf(":");
  if (colon > 0) {
    const ns = name.slice(0, colon);
    const local = name.slice(colon + 1);
    if (ns === "prop") return `.${local}`;
    if (ns === "bool") return `?${local}`;
    if (ns === "on") return `@${listener(tag, name, local)}`;
    if (ns === "document" || ns === "window") return `@${ns}:${listener(tag, name, local)}`;
    throw new JsxError(`<${tag} ${name}=…>: "${ns}:" is none of on:, prop:, bool:, document: and window:.`);
  }
  return kebab(name, declared);
}

/** The attribute a declared prop is observed as (`maxLength` is `max-length`); any other name as it is. */
export const kebab = (name: string, declared: ReadonlySet<string> | null) =>
  declared?.has(name) ? name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`) : name;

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
