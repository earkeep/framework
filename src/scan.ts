/**
 * The DOM-free half of preparing a template: turns the static strings of an `html` template into
 * markup with markers. Shared by the runtime and the Vite plugin, which runs it at build time.
 */

export const MARKER = "__ek__";
export const ATTR_SUFFIX = "$ek$";
export const START = "[";
export const END = "]";

export type ValueKind = "child" | "attr" | "ignored";

/** The name `scan` gives a spread in `Scanned.names`; the planner appends the names set after it. */
export const SPREAD = "...";

export interface Scanned {
  /** Markup with `<!--[--><!--]-->` for child bindings and `name$ek$="__ek__"` for attribute bindings. */
  html: string;
  /** Names of bound attributes, in order. */
  names: string[];
  /** What each value of the template is bound to. */
  kinds: ValueKind[];
}

export class ScanError extends Error {}

/** The modifiers a listener takes after its event name (`@click.prevent.stop`), in any order. */
export const MODIFIERS = ["prevent", "stop", "self", "capture", "passive"] as const;
export type Modifier = (typeof MODIFIERS)[number];

/**
 * A listener binding's name (`@click.prevent`, `@document:pointerdown.capture`) as the name without its modifiers
 * (`@click`) and the modifiers. An unknown, repeated or empty modifier, or `.passive` with `.prevent`, is a ScanError.
 */
export function splitModifiers(name: string, sep = "."): { name: string; mods: Modifier[] } {
  const [bare, ...words] = name.split(sep);
  const mods: Modifier[] = [];
  if (/^(@(document:|window:)?)?$/.test(bare)) throw new ScanError(`${name}: a listener needs an event name.`);
  for (const word of words) {
    if (!(MODIFIERS as readonly string[]).includes(word)) {
      const shown = word === "" ? "an empty one" : `"${sep}${word}"`;
      throw new ScanError(
        `${name}: ${shown} is no listener modifier. They are ${MODIFIERS.map((m) => sep + m).join(", ")}, lower case; a check of the key belongs in the handler.`,
      );
    }
    if (mods.includes(word as Modifier)) throw new ScanError(`${name}: the modifier "${sep}${word}" is written twice.`);
    mods.push(word as Modifier);
  }
  if (mods.includes("passive") && mods.includes("prevent")) {
    throw new ScanError(
      `${name}: a "${sep}passive" listener may not call preventDefault, so "${sep}passive" and "${sep}prevent" do not go together.`,
    );
  }
  return { name: bare, mods };
}

/** The event a listener key of a spread names (`@click.prevent`), without its `@`, and its modifiers: the template's own (TPL-27),
 * checked as it checks them; an event name with a dot that is none is as it was. */
export function listenerOf(key: string): { name: string; mods: readonly Modifier[] } {
  if (new RegExp(`\\.(${MODIFIERS.join("|")})(\\.|$)`).test(key)) {
    const split = splitModifiers(key);
    return { name: split.name.slice(1), mods: split.mods };
  }
  return { name: key.slice(1), mods: [] };
}

// Scanner states. Plain numbers, so the file runs with Node's type stripping.
const S = { Text: 0, Comment: 1, TagName: 2, Tag: 3, AfterEq: 4, Quoted: 5, Unquoted: 6, RawText: 7 } as const;

/** Elements whose content is raw text: bindings in them are text, not markup. */
const RAW = new Set(["script", "style", "textarea", "title"]);

export function scan(strings: readonly string[]): Scanned {
  let out = "";
  let state: number = S.Text;
  let attrName = "";
  let tagName = "";
  let rawTag = "";
  let nameEnd = -1;
  let quote = "";
  let bound = false;
  const names: string[] = [];
  const kinds: ValueKind[] = [];
  /** How many `bind` the tag being read has: the parser keeps one of two attributes of a name, so a second is refused here. */
  let binds = 0;

  const bindAttr = () => {
    if (!bound) {
      if (attrName[0] === "@") splitModifiers(attrName);
      else if (attrName.slice(1).includes(".")) {
        throw new ScanError(`${attrName}: modifiers (.prevent, .stop…) belong on a listener, written @name.modifier=\${…}.`);
      }
      if (attrName === "bind" && ++binds > 1) throw new ScanError(`<${tagName}> binds twice: bind is written once on an element (BLD-12).`);
      out = out.slice(0, nameEnd) + ATTR_SUFFIX + out.slice(nameEnd);
      names.push(attrName);
      bound = true;
    }
    out += MARKER;
    kinds.push("attr");
  };
  const bindSpread = () => {
    // Each marker needs a name of its own, or the parser would drop all but the first.
    out += ` ${SPREAD}${names.length}${ATTR_SUFFIX}="${MARKER}"`;
    names.push(SPREAD);
    kinds.push("attr");
  };
  const endTag = () => {
    const name = tagName.toLowerCase();
    state = RAW.has(name) ? S.RawText : S.Text;
    rawTag = name;
  };

  for (let i = 0; i < strings.length; i++) {
    const s = strings[i];
    for (let j = 0; j < s.length; j++) {
      const c = s[j];
      out += c;
      switch (state) {
        case S.Text:
          if (c === "<") {
            if (s.startsWith("!--", j + 1)) state = S.Comment;
            else if (/[a-zA-Z/]/.test(s[j + 1] ?? "")) {
              state = S.TagName;
              tagName = "";
              binds = 0;
            }
          }
          break;
        case S.RawText:
          if (c === "<" && s.slice(j + 1, j + 2 + rawTag.length).toLowerCase() === `/${rawTag}`) {
            state = S.TagName;
            tagName = "";
          }
          break;
        case S.Comment:
          if (out.endsWith("-->")) state = S.Text;
          break;
        case S.TagName:
          if (c === ">") endTag();
          else if (/\s/.test(c)) {
            state = S.Tag;
            attrName = "";
          } else tagName += c;
          break;
        case S.Tag:
          if (c === ">") endTag();
          else if (/\s/.test(c) || c === "/") attrName = "";
          else if (c === "=") state = S.AfterEq;
          else {
            attrName += c;
            nameEnd = out.length;
          }
          break;
        case S.AfterEq:
          if (c === '"' || c === "'") {
            quote = c;
            state = S.Quoted;
            bound = false;
          } else if (c === ">") endTag();
          else if (!/\s/.test(c)) {
            state = S.Unquoted;
            bound = false;
          }
          break;
        case S.Quoted:
          if (c === quote) {
            state = S.Tag;
            attrName = "";
          }
          break;
        case S.Unquoted:
          if (/\s/.test(c)) {
            state = S.Tag;
            attrName = "";
          } else if (c === ">") endTag();
          break;
      }
    }
    if (i === strings.length - 1) break;
    switch (state) {
      case S.Text:
        out += `<!--${START}--><!--${END}-->`;
        kinds.push("child");
        break;
      case S.Comment:
        kinds.push("ignored");
        break;
      case S.AfterEq:
        bound = false;
        bindAttr();
        state = S.Unquoted;
        break;
      case S.Quoted:
      case S.Unquoted:
        bindAttr();
        break;
      case S.RawText:
        throw new ScanError(`Bindings inside <${rawTag}> are not supported: ${strings.join("${…}")}`);
      case S.Tag:
        // In attribute-name position, between attributes: a spread. Right after part of a name, it is none.
        if (attrName !== "") throw new ScanError(`Bindings in element position are not supported: ${strings.join("${…}")}`);
        bindSpread();
        break;
      default:
        throw new ScanError(`Bindings in element position are not supported: ${strings.join("${…}")}`);
    }
  }
  return { html: out, names, kinds };
}
