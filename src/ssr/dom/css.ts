/** Constructable stylesheets and inline styles, as far as a server render needs them: kept as text. */

export class CSSRule {
  readonly cssText: string;

  constructor(cssText: string) {
    this.cssText = cssText;
  }
}

/** Split a stylesheet into its top-level rules: what is outside comments and strings, up to `;` or a closing `}`. */
export function splitRules(text: string): string[] {
  const rules: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
    } else if (c === '"' || c === "'") {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
    } else if (c === "{") {
      depth++;
    } else if (c === "}" || (c === ";" && depth === 0)) {
      if (c === "}") depth--;
      if (depth === 0) {
        const rule = stripComments(text.slice(start, i + 1)).trim();
        if (rule && rule !== ";") rules.push(rule);
        start = i + 1;
      }
    }
  }
  const rest = stripComments(text.slice(start)).trim();
  if (rest) rules.push(rest);
  return rules;
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?(\*\/|$)/g, "");

export class CSSStyleSheet {
  #rules: CSSRule[] = [];

  get cssRules(): CSSRule[] {
    return this.#rules;
  }

  replaceSync(text: string): void {
    this.#rules = splitRules(text).map((r) => new CSSRule(r));
  }

  async replace(text: string): Promise<this> {
    this.replaceSync(text);
    return this;
  }

  insertRule(rule: string, index = 0): number {
    this.#rules.splice(index, 0, new CSSRule(rule.trim()));
    return index;
  }

  deleteRule(index: number): void {
    this.#rules.splice(index, 1);
  }
}

const kebab = (name: string) => (name.startsWith("--") ? name : name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));

/** Declarations of a `style` attribute, in order. Values are kept as written. */
function parseDeclarations(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of text.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim();
    const value = part.slice(colon + 1).trim();
    if (name && value) out.set(name.startsWith("--") ? name : name.toLowerCase(), value);
  }
  return out;
}

/** An element's inline style, read from and written to its `style` attribute. Properties by camelCase
 * name (`style.backgroundColor`) work through a proxy. */
export class CSSStyleDeclaration {
  readonly #read: () => string | null;
  readonly #write: (text: string) => void;

  constructor(read: () => string | null, write: (text: string) => void) {
    this.#read = read;
    this.#write = write;
    // Its own members reach its private state, which the proxy does not have: they run on it.
    return new Proxy(this, {
      get(target, key) {
        if (typeof key === "string" && !(key in target)) return target.getPropertyValue(kebab(key));
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
      set(target, key, value) {
        if (typeof key === "string" && !(key in target)) target.setProperty(kebab(key), value);
        else Reflect.set(target, key, value, target);
        return true;
      },
    });
  }

  #declarations(): Map<string, string> {
    return parseDeclarations(this.#read() ?? "");
  }

  #save(declarations: Map<string, string>) {
    this.#write([...declarations].map(([k, v]) => `${k}: ${v};`).join(" "));
  }

  get cssText(): string {
    return [...this.#declarations()].map(([k, v]) => `${k}: ${v};`).join(" ");
  }

  set cssText(text: string) {
    this.#save(parseDeclarations(text));
  }

  get length(): number {
    return this.#declarations().size;
  }

  getPropertyValue(name: string): string {
    return this.#declarations().get(name) ?? "";
  }

  setProperty(name: string, value: string | null | undefined): void {
    const declarations = this.#declarations();
    if (value === null || value === undefined || value === "") declarations.delete(name);
    else declarations.set(name, String(value));
    this.#save(declarations);
  }

  removeProperty(name: string): string {
    const declarations = this.#declarations();
    const value = declarations.get(name) ?? "";
    declarations.delete(name);
    this.#save(declarations);
    return value;
  }
}
