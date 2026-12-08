/**
 * Spreads: a record in attribute position (`<li class="x" ${spread(attrs)} title=${t}>`) that sets, in
 * one binding, what a template cannot name in advance: the `data-*` and `aria-*` a caller hands on, the
 * rest props of a component. Each render's record replaces the last one's, so a name it no longer holds
 * comes off.
 *
 * The keys follow the template's own syntax: `name` is an attribute (a prop, when a component declares
 * it), `.name` a property, `?name` a boolean attribute and `@event` a listener.
 */

import { attributeText, isMapped } from "./attrs.ts";
import { flushNow } from "./scheduler.ts";

/** What a spread may hold. */
export type SpreadProps = Readonly<Record<string, unknown>>;

/** What `spread()` returns: the record, to be handed to a spread part. */
export class SpreadResult {
  constructor(readonly record: SpreadProps) {}
}

/** Marks a record as a spread. A record in attribute position works without it; the helper says what it is. */
export function spread(props: SpreadProps | null | undefined): SpreadResult {
  return new SpreadResult(snapshot(props));
}

/** A copy of a record's entries, made where the part reads its value, so a record that is observable (the rest
 * props) is read in the part's own reactive scope and the part updates when an entry changes. */
export function snapshot(value: unknown): SpreadProps {
  const record = value instanceof SpreadResult ? value.record : value;
  return isMapped(record) ? { ...(record as SpreadProps) } : {};
}

/** Set on a component element (element.ts): puts a property no prop declares into its rest props. */
export const REST_SET: unique symbol = Symbol.for("earkeep.restSet") as never;
/** Set on a component element: whether a key is one of its declared props. */
export const IS_PROP: unique symbol = Symbol.for("earkeep.isProp") as never;

type Component = { [REST_SET](key: string, value: unknown): void; [IS_PROP](key: string): boolean };

/** Assign a property: one of a component's declared props or of the DOM as it is, anything else among its rest props. */
export function setProperty(el: Element, key: string, value: unknown): void {
  const component = el as unknown as Partial<Component>;
  if (component[REST_SET] && !(key in Object.getPrototypeOf(el))) component[REST_SET](key, value);
  else (el as unknown as Record<string, unknown>)[key] = value;
}

const LIVE = new Set(["value", "checked", "selected"]);

type Kind = "attr" | "prop" | "bool" | "event";

/** What a spread part has put on its element, to bring it up to date with the next record. */
export class SpreadState {
  /** By key as written: what it did, and the last value it wrote (not for listeners). */
  private applied = new Map<string, { kind: Kind; last: unknown }>();
  private listeners = new Map<string, { handler: unknown; fn: (e: Event) => void }>();

  constructor(
    private el: Element,
    /** Names a binding later in the same tag sets: they win over this spread, whenever it runs. */
    private later: ReadonlySet<string>,
    private host: unknown,
  ) {}

  set(value: unknown) {
    const record = snapshot(value);
    const seen = new Set<string>();
    for (const [key, v] of Object.entries(record)) {
      const name = bare(key);
      if (this.later.has(name.toLowerCase())) continue;
      const kind = key[0] === "@" ? "event" : key[0] === "." ? "prop" : key[0] === "?" ? "bool" : null;
      if (kind === "event") {
        if (this.listen(name, v)) seen.add(key);
      } else if (kind === "prop") {
        this.prop(key, name, v);
        seen.add(key);
      } else if (kind === "bool") {
        this.bool(key, name, v);
        seen.add(key);
      } else if (this.plain(key, v)) seen.add(key);
    }
    for (const key of [...this.applied.keys(), ...[...this.listeners.keys()].map((n) => `@${n}`)]) {
      if (!seen.has(key)) this.remove(key);
    }
  }

  private listen(type: string, handler: unknown): boolean {
    if (typeof handler !== "function" && !(isMapped(handler) && "handleEvent" in (handler as object))) return false;
    const have = this.listeners.get(type);
    if (have) have.handler = handler;
    else {
      const entry = {
        handler,
        fn: (e: Event) => {
          try {
            const h = entry.handler as ((e: Event) => void) | { handleEvent(e: Event): void };
            if (typeof h === "function") h.call(this.host, e);
            else h.handleEvent(e);
          } finally {
            flushNow();
          }
        },
      };
      this.listeners.set(type, entry);
      this.el.addEventListener(type, entry.fn);
    }
    return true;
  }

  private prop(key: string, name: string, value: unknown) {
    const have = this.applied.get(key);
    if (!LIVE.has(name) && have && Object.is(have.last, value)) return;
    if (LIVE.has(name)) {
      if ((this.el as unknown as Record<string, unknown>)[name] !== value) setProperty(this.el, name, value);
    } else setProperty(this.el, name, value);
    this.applied.set(key, { kind: "prop", last: value });
  }

  private bool(key: string, name: string, value: unknown) {
    const on = !!value;
    if (this.applied.get(key)?.last !== on) this.el.toggleAttribute(name, on);
    this.applied.set(key, { kind: "bool", last: on });
  }

  /** An attribute, or the prop of a component that declares it; an object or function is a property. */
  private plain(key: string, value: unknown): boolean {
    const component = this.el as unknown as Partial<Component>;
    const declared = !!component[IS_PROP]?.(key);
    const mapped = isMapped(value) && /^(class|style)$/i.test(key);
    if (declared || (!mapped && (typeof value === "function" || isMapped(value)))) {
      this.prop(key, key, value);
      return true;
    }
    const text = value === true ? "" : value === false || value === null || value === undefined ? null : attributeText(key, value);
    const have = this.applied.get(key);
    if (text === null || (mapped && text === "")) return false;
    if (have?.last !== text) this.el.setAttribute(key, text);
    this.applied.set(key, { kind: "attr", last: text });
    return true;
  }

  private remove(key: string) {
    if (key[0] === "@") {
      const type = key.slice(1);
      const entry = this.listeners.get(type)!;
      this.el.removeEventListener(type, entry.fn);
      this.listeners.delete(type);
      return;
    }
    const { kind } = this.applied.get(key)!;
    this.applied.delete(key);
    const name = bare(key);
    if (kind === "prop") setProperty(this.el, name, undefined);
    else this.el.removeAttribute(name);
  }

  dispose() {
    for (const [type, { fn }] of this.listeners) this.el.removeEventListener(type, fn);
    this.listeners.clear();
  }
}

/** A key without its `.`, `?` or `@` prefix. */
export const bare = (key: string): string => (key[0] === "." || key[0] === "?" || key[0] === "@" ? key.slice(1) : key);
