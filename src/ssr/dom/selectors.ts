/**
 * The selectors a server render needs: type, `*`, `#id`, `.class`, attributes (`[a]`, `[a=v]`, `~=`, `^=`, `$=`,
 * `*=`), `:not()` of those, and the descendant and child combinators, in comma-separated lists. Anything else
 * throws, naming the selector, rather than matching wrongly.
 */

export interface SelectorElement {
  readonly localName: string;
  readonly parentElement: SelectorElement | null;
  getAttribute(name: string): string | null;
}

type Test = (el: SelectorElement) => boolean;
/** Compounds right to left, each with the combinator that joins it to the one on its left. */
type Complex = { test: Test; combinator: " " | ">" | null }[];

const cache = new Map<string, Complex[]>();

export function compile(selector: string): Complex[] {
  let list = cache.get(selector);
  if (!list) {
    list = new Parser(selector).list();
    if (cache.size > 500) cache.clear();
    cache.set(selector, list);
  }
  return list;
}

export function matches(el: SelectorElement, selector: string): boolean {
  return compile(selector).some((complex) => matchComplex(el, complex, 0));
}

function matchComplex(el: SelectorElement, complex: Complex, i: number): boolean {
  if (!complex[i].test(el)) return false;
  const combinator = complex[i].combinator;
  if (!combinator) return true;
  if (combinator === ">") return !!el.parentElement && matchComplex(el.parentElement, complex, i + 1);
  for (let p = el.parentElement; p; p = p.parentElement) if (matchComplex(p, complex, i + 1)) return true;
  return false;
}

const NAME = /^(?:\\.|[\w -￿-])+/;

class Parser {
  #i = 0;
  readonly source: string;

  constructor(source: string) {
    this.source = source;
  }

  #fail(): never {
    throw new DOMException(`'${this.source}' is not a selector the server render supports`, "SyntaxError");
  }

  #space(): boolean {
    const start = this.#i;
    while (/\s/.test(this.source[this.#i] ?? "")) this.#i++;
    return this.#i > start;
  }

  #name(): string {
    const m = NAME.exec(this.source.slice(this.#i));
    if (!m) this.#fail();
    this.#i += m[0].length;
    return m[0].replace(/\\(.)/g, "$1");
  }

  list(): Complex[] {
    const out: Complex[] = [];
    for (;;) {
      this.#space();
      out.push(this.#complex());
      if (this.#i >= this.source.length) return out;
      // #complex() stops only at the end or at a comma.
      this.#i++;
    }
  }

  #complex(): Complex {
    const parts: Complex = [{ test: this.#compound(), combinator: null }];
    for (;;) {
      const spaced = this.#space();
      const c = this.source[this.#i];
      if (c === undefined || c === ",") break;
      let combinator: " " | ">" = " ";
      if (c === ">") {
        combinator = ">";
        this.#i++;
        this.#space();
      } else if (!spaced) {
        this.#fail();
      }
      // Right to left: the subject first, each with the combinator to the compound on its left.
      parts.unshift({ test: this.#compound(), combinator });
    }
    return parts;
  }

  #compound(): Test {
    const tests: Test[] = [];
    const c = this.source[this.#i];
    if (c === "*") {
      this.#i++;
    } else if (c !== undefined && NAME.test(this.source.slice(this.#i))) {
      const name = this.#name().toLowerCase();
      tests.push((el) => el.localName.toLowerCase() === name);
    }
    for (;;) {
      const c = this.source[this.#i];
      if (c === "#") {
        this.#i++;
        const id = this.#name();
        tests.push((el) => el.getAttribute("id") === id);
      } else if (c === ".") {
        this.#i++;
        const name = this.#name();
        tests.push((el) => (el.getAttribute("class") ?? "").split(/\s+/).includes(name));
      } else if (c === "[") {
        tests.push(this.#attribute());
      } else if (this.source.startsWith(":not(", this.#i)) {
        this.#i += 5;
        this.#space();
        const inner = this.#compound();
        this.#space();
        if (this.source[this.#i] !== ")") this.#fail();
        this.#i++;
        tests.push((el) => !inner(el));
      } else {
        break;
      }
    }
    if (!tests.length && this.source[this.#i - 1] !== "*") this.#fail();
    return (el) => tests.every((t) => t(el));
  }

  #attribute(): Test {
    this.#i++;
    this.#space();
    const name = this.#name().toLowerCase();
    this.#space();
    const op = /^([~^$*]?=)/.exec(this.source.slice(this.#i))?.[1];
    if (!op) {
      if (this.source[this.#i] !== "]") this.#fail();
      this.#i++;
      return (el) => el.getAttribute(name) !== null;
    }
    this.#i += op.length;
    this.#space();
    let value: string;
    const quote = this.source[this.#i];
    if (quote === '"' || quote === "'") {
      const end = this.source.indexOf(quote, this.#i + 1);
      if (end < 0) this.#fail();
      value = this.source.slice(this.#i + 1, end);
      this.#i = end + 1;
    } else {
      value = this.#name();
    }
    this.#space();
    if (this.source[this.#i] !== "]") this.#fail();
    this.#i++;
    const compare: Record<string, (a: string) => boolean> = {
      "=": (a) => a === value,
      "~=": (a) => a.split(/\s+/).includes(value),
      "^=": (a) => value !== "" && a.startsWith(value),
      "$=": (a) => value !== "" && a.endsWith(value),
      "*=": (a) => value !== "" && a.includes(value),
    };
    const test = compare[op];
    return (el) => {
      const a = el.getAttribute(name);
      return a !== null && test(a);
    };
  }
}
