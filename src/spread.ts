/**
 * Attributes from a record, for what a template cannot name in advance: a caller's `data-*` and `aria-*`
 * handed on to the element a helper draws. `true` writes a bare attribute; `false`, `null` and `undefined`
 * leave it out. Used as a ref (`<li ref=${spread(attrs)}>`): each render's record replaces the last one's,
 * so an attribute it no longer names comes off.
 */

/** The attributes a spread last put on each element. */
const spreadOn = new WeakMap<Element, Set<string>>();

export type SpreadAttributes = Record<string, string | number | boolean | null | undefined>;

export function spread(attributes: SpreadAttributes): (el: Element | null) => void {
  return (el) => {
    // Called with null when the next render brings another record, which then reconciles.
    if (!el) return;
    const before = spreadOn.get(el);
    const now = new Set<string>();
    for (const [name, value] of Object.entries(attributes)) {
      if (value === false || value === null || value === undefined) continue;
      now.add(name);
      el.setAttribute(name, value === true ? "" : String(value));
    }
    if (before) for (const name of before) if (!now.has(name)) el.removeAttribute(name);
    spreadOn.set(el, now);
  };
}
