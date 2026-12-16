/**
 * What a `class` or `style` binding accepts besides a string: a class list (an array, nested arrays and
 * objects allowed) and a style record. Shared by attribute bindings and spreads, which are the only two
 * ways a value reaches an element's `class` or `style`.
 */

/** The class names a value stands for: a string as it is; an array's entries (falsy ones dropped, nested
 * arrays and objects mapped the same way) joined by spaces; an object's keys with a truthy value. */
export function classOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(classOf).filter(Boolean).join(" ");
  if (value && typeof value === "object") {
    return Object.keys(value)
      .filter((k) => (value as Record<string, unknown>)[k])
      .join(" ");
  }
  return typeof value === "number" && value ? String(value) : "";
}

/** The `style` text of a record: its entries as `property:value`, a camelCase name in kebab case (a lowercase
 * `ms`, `webkit` or `moz` prefix gets its leading hyphen) and a `--custom` one as written, `null`, `undefined`
 * and `false` left out. An array's entries (strings, records, arrays) are joined by `;`. */
export function styleOf(value: object): string {
  if (Array.isArray(value)) {
    return value
      .map((v) => (typeof v === "string" ? v.trim().replace(/;+$/, "") : isMapped(v) ? styleOf(v as object) : ""))
      .filter(Boolean)
      .join(";");
  }
  return Object.entries(value)
    .filter(([, v]) => v !== null && v !== undefined && v !== false)
    .map(
      ([k, v]) =>
        `${k.startsWith("--") ? k : k.replace(/^(ms|webkit|moz)(?=[A-Z])/, "-$1").replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${v}`,
    )
    .join(";");
}

/** The text of an attribute value: `class` and `style` map arrays and objects, anything else is a string. */
export function attributeText(name: string, value: unknown): string {
  const key = name.toLowerCase();
  if (isMapped(value) && key === "class") return classOf(value);
  if (isMapped(value) && key === "style") return styleOf(value as object);
  return String(value ?? "");
}

/** Whether `value` is an array or object, which `class` and `style` map. */
export const isMapped = (value: unknown): boolean => value !== null && typeof value === "object";

/** The elements whose property a visitor can change by using the page, by property. */
const FIELDS: Record<string, readonly string[]> = {
  checked: ["input"],
  selected: ["option"],
  value: ["input", "textarea", "select"],
  valueAsNumber: ["input"],
};

/**
 * Whether the visitor changed a field a server drew, before its host woke: it no longer holds what the server's markup says
 * (the attribute: `defaultSelected` and friends are not there in every DOM). An element that is not a native field has no such
 * state, whatever properties of its own it has.
 */
export function visitorChanged(el: Element, key: string): boolean {
  if (!FIELDS[key].includes(el.localName)) return false;
  const field = el as unknown as Record<string, unknown>;
  if (key === "checked") return field.checked !== el.hasAttribute("checked");
  if (key === "selected") return field.selected !== el.hasAttribute("selected");
  return el.localName === "select" ? selectChanged(el as HTMLSelectElement) : field.value !== field.defaultValue;
}

/** Whether any option of a select is not as the server marked it: the first one that can be chosen shows when none is marked and it shows one. */
export function selectChanged(select: HTMLSelectElement): boolean {
  const options = [...select.options];
  const marked = options.some((o) => o.hasAttribute("selected"));
  // (the first that is not disabled, itself or by its group)
  const first = options.find((o) => !o.disabled && !o.closest("optgroup[disabled]"));
  return options.some((o) => o.selected !== (marked ? o.hasAttribute("selected") : !select.multiple && o === first));
}
