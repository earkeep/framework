/**
 * Two-way binding: `bind=${path}` (JSX `bind={path}`) lowered, at build time, to the bindings an author would have written
 * by hand: the property read, a listener, and the write, which the delegated dispatcher follows with a flush like any
 * handler. The attribute names no property: the element (its tag, its `type`, `multiple`) and the path's type decide the
 * property, the event and the conversion, from the table in `templates.html#bind`.
 *
 * Written against the TypeScript tree, as bind.ts is: the `html` front end and JSX hand it the same parts and expressions.
 */

import ts from "typescript";
import type { PartPlan, Planned, PlannedElement } from "../../plan.ts";
import { SPREAD } from "../../scan.ts";
import { unwrap } from "./handler.ts";
import { JsxNodeError } from "../jsx.ts";

/** What lowering asks of the project. */
export interface BindEnv {
  /** The checker and the node of its own tree that stands for `e`; null when the file was changed by another plugin first
   * (the structure is still checked, the types are not). */
  typed(e: ts.Expression): { checker: ts.TypeChecker; node: ts.Expression } | null;
  /** The props' types and the events of the element of the project with this tag; null for a tag that is none. */
  component(tag: string): { propTypes: Record<string, ts.Type>; events: Record<string, ts.Type> } | null;
}

/** One value of the compiled template that a `bind` became: its code, and whether it is a thunk (a read, evaluated by the part
 * in its own reactive scope) or a value that is passed as it is (a listener). */
export interface BindValue {
  code: string;
  lazy: boolean;
}

const TEXT_TYPES = new Set(["text", "search", "url", "tel", "email", "password"]);
const NUMBER_TYPES = new Set(["number", "range"]);
const DATE_TYPES = new Set(["date", "time", "month", "week", "datetime-local"]);

type Row =
  | { kind: "text" | "number" | "checkbox" | "radio" | "select" | "details" | "custom" }
  | { kind: "date"; type: string }
  | { kind: "multiple" };

const fail = (message: string, node: ts.Node): never => {
  throw new JsxNodeError(message, node);
};

/** The element's row of the table: what `bind` means on it, or a build error (BLD-9). */
function rowOf(tag: string, el: PlannedElement, node: ts.Node, env: BindEnv): Row {
  const name = (n: string) => `<${tag}${n}>`;
  if (el.bound.includes("type") && tag === "input")
    fail(`bind on ${name("")}: type must be written as text, since the property and the event depend on it (BLD-9).`, node);
  if (el.bound.includes("multiple") && tag === "select")
    fail(`bind on ${name("")}: multiple must be written as text, since the property and the event depend on it (BLD-9).`, node);
  if ("contenteditable" in el.attrs || el.bound.includes("contenteditable"))
    fail(`bind on ${name("")}: an editable element owns its selection and history; read it in a handler (BLD-9).`, node);
  if (tag === "textarea") return { kind: "text" };
  if (tag === "select") return { kind: "multiple" in el.attrs ? "multiple" : "select" };
  if (tag === "details") return { kind: "details" };
  if (tag === "input") {
    const type = (el.attrs.type ?? "text").toLowerCase();
    if (TEXT_TYPES.has(type) || type === "") return { kind: "text" };
    if (NUMBER_TYPES.has(type)) return { kind: "number" };
    if (DATE_TYPES.has(type)) return { kind: "date", type };
    if (type === "checkbox" || type === "radio") return { kind: type };
    return fail(`bind on ${name(` type="${type}"`)} has no meaning: read it in a handler (BLD-9).`, node);
  }
  if (tag.includes("-")) {
    const found = env.component(tag);
    if (!found || !("value" in found.propTypes) || !("input" in found.events))
      fail(
        `bind on <${tag}> needs a prop called value and a declared input event whose detail is the new value: ${
          found ? "it has " + (!("value" in found.propTypes) ? "no value prop" : "no input event") : "it is not an element of the project"
        } (BLD-9).`,
        node,
      );
    return { kind: "custom" };
  }
  return fail(
    `bind on ${name("")} has no meaning: it is for input, textarea, select, details and elements that declare value and input (BLD-9).`,
    node,
  );
}

/** The properties a row sets, which an explicit binding of the same one would fight (BLD-11), and the one it reads into. */
function propertiesOf(row: Row): { key: string; owned: string[] } {
  switch (row.kind) {
    case "number":
      return { key: "valueAsNumber", owned: ["value", "valueasnumber"] };
    case "date":
      return { key: "value", owned: ["value", "valueasdate"] };
    case "checkbox":
    case "radio":
      return { key: "checked", owned: ["checked"] };
    case "details":
      return { key: "open", owned: ["open"] };
    case "multiple":
      return { key: "selectedValues", owned: ["selectedvalues"] };
    default:
      return { key: "value", owned: ["value"] };
  }
}

/** `a`, `(a)` and `a!` stand for `a`; a cast does not, since a cast value is not a place to write to. */
function plain(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  return e;
}

/** A path the binding can write, as source text: a name, `this`, or properties and elements of a path, not read optionally. */
function pathText(e: ts.Expression, source: ts.SourceFile): string | null {
  const text = (n: ts.Expression): string | null => {
    n = plain(n);
    if (ts.isIdentifier(n) || n.kind === ts.SyntaxKind.ThisKeyword || ts.isStringLiteral(n) || ts.isNumericLiteral(n))
      return n.getText(source);
    if (ts.isPropertyAccessExpression(n) && !n.questionDotToken) {
      const object = text(n.expression);
      return object === null ? null : `${object}.${n.name.getText(source)}`;
    }
    if (ts.isElementAccessExpression(n) && !n.questionDotToken) {
      const object = text(n.expression);
      const key = text(n.argumentExpression);
      return object === null || key === null ? null : `${object}[${key}]`;
    }
    return null;
  };
  const last = plain(e);
  const out = text(last);
  // Only the last step is assigned to: it must be a name or a member, not a literal or `this`.
  return out !== null && (ts.isIdentifier(last) || ts.isPropertyAccessExpression(last) || ts.isElementAccessExpression(last)) ? out : null;
}

/** Whether the typed node can be assigned to: not a constant, a parameter, an import, a read-only member, a getter with no setter. */
function assignable(typed: { checker: ts.TypeChecker; node: ts.Expression }): string | null {
  const node = unwrap(typed.node);
  const target = ts.isPropertyAccessExpression(node) ? node.name : ts.isElementAccessExpression(node) ? node.argumentExpression : node;
  const symbol = typed.checker.getSymbolAtLocation(ts.isElementAccessExpression(node) ? node : target);
  if (!symbol) return null;
  // A property of a mapped or synthetic type (`Record<"a" | "b", string>`) has no declaration: it is assignable.
  const declarations = symbol.declarations ?? [];
  if (symbol.flags & ts.SymbolFlags.Alias) return "an import";
  if (symbol.flags & ts.SymbolFlags.Variable && !(symbol.flags & ts.SymbolFlags.Property)) {
    const declaration = symbol.valueDeclaration;
    if (declaration && ts.isParameter(declaration)) return "a parameter";
    if (declaration && ts.isVariableDeclaration(declaration) && ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) return "a const";
    return null;
  }
  if (symbol.flags & ts.SymbolFlags.GetAccessor && !(symbol.flags & ts.SymbolFlags.SetAccessor)) return "a getter with no setter";
  if (symbol.flags & ts.SymbolFlags.Property) {
    return declarations.some((d) => ts.getCombinedModifierFlags(d as ts.Declaration) & ts.ModifierFlags.Readonly) ? "readonly" : null;
  }
  if (symbol.flags & ts.SymbolFlags.GetAccessor) return null;
  return symbol.flags & ts.SymbolFlags.Method ? "a method" : "not a variable or a property";
}

const nullish = (t: ts.Type) => !!(t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void));

/** What the checker says of a path's type, in the forms the rows ask for. */
class Typing {
  readonly checker: ts.TypeChecker;
  readonly type: ts.Type;

  constructor(checker: ts.TypeChecker, type: ts.Type) {
    this.checker = checker;
    this.type = type;
  }

  /** The members of the type with `null` and `undefined` taken out. */
  get members(): ts.Type[] {
    const all = this.type.isUnion() ? this.type.types : [this.type];
    return all.filter((t) => !nullish(t));
  }

  get nullable(): boolean {
    return (this.type.isUnion() ? this.type.types : [this.type]).some(nullish);
  }

  all(pred: (t: ts.Type) => boolean): boolean {
    const members = this.members;
    return members.length > 0 && members.every(pred);
  }

  string = () => this.all((t) => !!(t.flags & ts.TypeFlags.String));
  /** A string or a literal of one: a choice among values. */
  choice = () => this.all((t) => !!(t.flags & ts.TypeFlags.StringLike));
  number = () => this.all((t) => !!(t.flags & ts.TypeFlags.Number));
  boolean = () => this.all((t) => !!(t.flags & ts.TypeFlags.BooleanLike));
  date = () => this.all((t) => t.getSymbol()?.name === "Date");
  /** `string[]` or `Set<string>`: which one, or null. */
  collection(): "array" | "set" | null {
    const only = this.members;
    // A null collection has nothing to ask `includes` or `has` of.
    if (only.length !== 1 || this.nullable) return null;
    const name = only[0].getSymbol()?.name;
    const kind = name === "Array" || name === "ReadonlyArray" ? "array" : name === "Set" || name === "ReadonlySet" ? "set" : null;
    if (!kind) return null;
    const [item] = this.checker.getTypeArguments(only[0] as ts.TypeReference);
    return item!.flags & ts.TypeFlags.StringLike ? kind : null;
  }

  /** Whether the literal `value` is one of a union of literals (or the type is not one). */
  admits(value: string): boolean {
    const literals = this.members.filter((t) => t.isStringLiteral());
    return literals.length === 0 || literals.some((t) => (t as ts.StringLiteralType).value === value);
  }

  show() {
    return this.checker.typeToString(this.type);
  }
}

/** The value a radio or an array checkbox stands for, as source text: its static `value`, or the expression it is bound to. */
function valueOf(
  planned: Planned,
  index: number,
  expressions: readonly ts.Expression[],
  el: PlannedElement,
): { text: string; literal?: string } | null {
  if ("value" in el.attrs) return { text: JSON.stringify(el.attrs.value), literal: el.attrs.value };
  const part = planned.parts.find((p) => p[0] === index && p[3] === "value" && p[4]?.length === 2);
  return part ? { text: expressions[part[1]].getText(), literal: undefined } : null;
}

/**
 * Replace each `bind` part of `planned` by the parts it stands for, and return the values they take instead of the bind's own
 * (by the index of the expression it was written with). `planned` changes: the parts, their tags and elements, and the
 * offsets of every part after one. Throws a JsxNodeError (BLD-8 to BLD-12) for a bind that cannot be lowered.
 */
export function lowerBinds(
  planned: Planned,
  expressions: readonly ts.Expression[],
  source: ts.SourceFile,
  env: BindEnv,
): Map<number, BindValue[]> | null {
  if (!planned.parts.some((p) => p[3] === "bind")) return null;
  const values = new Map<number, BindValue[]>();
  const parts: PartPlan[] = [];
  const tags: string[] = [];
  const elements: PlannedElement[] = [];
  let shift = 0;

  planned.parts.forEach((part, i) => {
    const name = part[3];
    if (name !== "bind") {
      parts.push([part[0], part[1] + shift, ...part.slice(2)] as unknown as PartPlan);
      tags.push(planned.tags[i]);
      elements.push(planned.sites[i]);
      return;
    }
    const expression = expressions[part[1]];
    const tag = planned.tags[i];
    const el = planned.sites[i];
    const statics = part[4]!;
    if (statics.length !== 2 || statics[0] !== "" || statics[1] !== "")
      fail(`bind takes one path and no text around it, as in bind=\${vm.draft} (BLD-8).`, expression);
    const lowered = lowerOne(planned, part, expression, expressions, source, env, tag, el);
    // A spread before it in the tag yields to the property it binds, as to any binding after it.
    for (const other of parts) {
      if (other[0] === part[0] && typeof other[3] === "string" && other[3].startsWith(SPREAD)) {
        other[3] =
          SPREAD +
          other[3]
            .slice(SPREAD.length)
            .split(" ")
            .map((word) => (word === "bind" ? lowered.owned.join(" ") : word))
            .join(" ");
      }
    }
    values.set(part[1], lowered.values);
    lowered.names.forEach((n, k) => {
      parts.push([part[0], part[1] + shift + k, [...part[2]], n, ["", ""]]);
      tags.push(tag);
      elements.push(el);
    });
    shift += lowered.names.length - 1;
  });
  planned.parts = parts;
  planned.tags = tags;
  planned.sites = elements;
  return values;
}

function lowerOne(
  planned: Planned,
  part: PartPlan,
  expression: ts.Expression,
  expressions: readonly ts.Expression[],
  source: ts.SourceFile,
  env: BindEnv,
  tag: string,
  el: PlannedElement,
): { names: string[]; values: BindValue[]; key: string; owned: string[] } {
  // BLD-12: once (the scanner refuses a second), and not before a spread, which would write the same property over it.
  const at = el.bound.indexOf("bind");
  if (el.bound.slice(at + 1).some((n) => n.startsWith(SPREAD)))
    fail(
      `bind on <${tag}> is written before a spread, which could set the same property over it: write bind after the spread (BLD-12).`,
      expression,
    );

  const text = pathText(expression, source);
  if (text === null)
    return fail(
      `bind takes a path that can be assigned to (vm.draft, this.title): ${expression.getText()} is not one. A write with logic is a getter and setter pair on the ViewModel (BLD-8).`,
      expression,
    );
  const typed = env.typed(expression);
  const refused = typed && assignable(typed);
  if (refused)
    fail(
      `bind=\${${expression.getText()}} is ${refused}, which cannot be assigned to: bind takes a path with a setter (BLD-8).`,
      expression,
    );

  const row = rowOf(tag, el, expression, env);
  const { key, owned } = propertiesOf(row);
  // BLD-11: the property the row sets is not also written by hand.
  const written = [...Object.keys(el.attrs), ...el.bound.filter((n) => n !== "bind").map((n) => n.replace(/^[.?]/, "").toLowerCase())];
  const clash = written.find((n) => owned.includes(n));
  if (clash) fail(`bind on <${tag}> sets ${key}: it cannot be written beside ${clash}= on the same element (BLD-11).`, expression);

  const typing = typed ? new Typing(typed.checker, typed.checker.getTypeAtLocation(typed.node)) : null;
  const need = (ok: () => boolean, wanted: string) => {
    if (typing && !ok())
      fail(
        `bind on <${tag}${row.kind === "date" ? ` type="${row.type}"` : ""}> needs a path of type ${wanted}: ${text} is ${typing.show()} (BLD-10).`,
        expression,
      );
  };
  // Without the checker (another plugin changed the file) a path may be empty.
  const nullable = typing ? typing.nullable : true;
  const P = text;
  const read = (code: string): BindValue => ({ code: `() => (${code})`, lazy: true });
  const listener = (code: string): BindValue => ({ code: `(__e) => { ${code} }`, lazy: false });
  const lower = (names: string[], values: BindValue[]) => ({ names, values, key, owned });

  switch (row.kind) {
    case "text":
      need(() => typing!.string(), "string");
      return lower(
        [".value", "@input", "@compositionend"],
        [
          read(`${P} ?? ""`),
          // A composition (IME) is written when it ends, not as it goes: the field would be rewritten under the user's hands.
          listener(`if (!__e.isComposing) ${P} = __e.currentTarget.value;`),
          listener(`${P} = __e.currentTarget.value;`),
        ],
      );
    case "number":
      need(() => typing!.number(), "number or number | null");
      return lower(
        // The number is set as a number, and only when the field does not already hold it: "1." and "1e3" are what the
        // user is in the middle of writing, and the model that follows them must not rewrite them.
        [".valueAsNumber", "@input"],
        [
          read(`${P} ?? NaN`),
          listener(`const __n = __e.currentTarget.valueAsNumber; if (__n === __n) ${P} = __n;${nullable ? ` else ${P} = null;` : ""}`),
        ],
      );
    case "date": {
      const dated = typing?.date() ?? false;
      need(() => (dated ? row.type !== "datetime-local" : typing!.string()), "string, or a Date where the type has one");
      if (!dated) return lower([".value", "@input"], [read(`${P} ?? ""`), listener(`${P} = __e.currentTarget.value;`)]);
      return lower(
        [".valueAsDate", "@input"],
        [
          read(`${P} ?? null`),
          listener(`const __d = __e.currentTarget.valueAsDate; if (__d) ${P} = __d;${nullable ? ` else ${P} = null;` : ""}`),
        ],
      );
    }
    case "select":
      need(() => typing!.choice(), "string");
      return lower([".value", "@change"], [read(`${P} ?? ""`), listener(`${P} = __e.currentTarget.value;`)]);
    case "multiple":
      need(() => typing!.collection() === "array", "string[]");
      return lower(
        [".selectedValues", "@change"],
        [read(`${P} ?? []`), listener(`${P} = Array.from(__e.currentTarget.selectedOptions, (__o) => __o.value);`)],
      );
    case "details":
      need(() => typing!.boolean(), "boolean");
      return lower([".open", "@toggle"], [read(`!!${P}`), listener(`${P} = __e.currentTarget.open;`)]);
    case "radio": {
      const value = valueOf(planned, part[0], expressions, el);
      if (!value)
        fail(`bind on <${tag} type="radio"> needs the value this radio stands for: write value="daily" on it (BLD-9).`, expression);
      need(
        () => typing!.choice() && (value!.literal === undefined || typing!.admits(value!.literal)),
        "string, one that admits the value of the radio",
      );
      return lower(
        [".checked", "@change"],
        [read(`${P} === ${value!.text}`), listener(`const __t = __e.currentTarget; if (__t.checked) ${P} = __t.value;`)],
      );
    }
    case "checkbox": {
      const collection = typing?.collection() ?? null;
      if (typing && collection === null) need(() => typing.boolean(), "boolean, string[] or Set<string>");
      if (!typing || collection === null)
        return lower([".checked", "@change"], [read(`!!${P}`), listener(`${P} = __e.currentTarget.checked;`)]);
      const value = valueOf(planned, part[0], expressions, el);
      if (!value)
        fail(
          `bind on a checkbox over a string[] or a Set<string> needs the value it stands for: write value="mon" on it (BLD-9).`,
          expression,
        );
      if (collection === "array") {
        return lower(
          [".checked", "@change"],
          [
            read(`${P}.includes(${value!.text})`),
            listener(
              `const __t = __e.currentTarget; ${P} = __t.checked ? (${P}.includes(__t.value) ? ${P} : [...${P}, __t.value]) : ${P}.filter((__x) => __x !== __t.value);`,
            ),
          ],
        );
      }
      return lower(
        [".checked", "@change"],
        [
          read(`${P}.has(${value!.text})`),
          listener(
            `const __t = __e.currentTarget; const __s = new Set(${P}); if (__t.checked) __s.add(__t.value); else __s.delete(__t.value); ${P} = __s;`,
          ),
        ],
      );
    }
    case "custom": {
      const found = env.component(tag)!;
      if (typing) {
        const c = typing.checker;
        const detail = found.events.input.getProperty("detail");
        const sent = detail && c.getTypeOfSymbolAtLocation(detail, typed!.node);
        const held = found.propTypes.value;
        if (!c.isTypeAssignableTo(typing.type, held))
          fail(
            `bind on <${tag}>: ${text} is ${typing.show()}, which its value prop (${c.typeToString(held)}) does not take (BLD-10).`,
            expression,
          );
        if (sent && !c.isTypeAssignableTo(sent, typing.type))
          fail(
            `bind on <${tag}>: its input event carries ${c.typeToString(sent)}, which ${text} (${typing.show()}) does not take (BLD-10).`,
            expression,
          );
      }
      return lower(
        [".value", "@input"],
        // The event the element declared: an input of something inside it that bubbles up is none of its value, and a
        // native one an element with a shadow root lets through reaches its host retargeted, as an InputEvent, not a CustomEvent.
        // A composed one of an element inside its shadow root is retargeted too: where it came from is the first of its path.
        [read(P), listener(`if (__e instanceof CustomEvent && __e.composedPath()[0] === __e.currentTarget) ${P} = __e.detail;`)],
      );
    }
  }
}
