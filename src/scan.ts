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

  const bindAttr = () => {
    if (!bound) {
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
