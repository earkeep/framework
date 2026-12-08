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

/** The `style` text of a record: its entries as `property:value`, a
 * camelCase name in kebab case and a `--custom` one as written, `null`, `undefined` and `false` left out. */
export function styleOf(value: object): string {
  return Object.entries(value)
    .filter(([, v]) => v !== null && v !== undefined && v !== false)
    .map(([k, v]) => `${k.startsWith("--") ? k : k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${v}`)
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
