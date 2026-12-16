/**
 * Spreads: a record in attribute position (`<li class="x" ${spread(attrs)} title=${t}>`) that sets, in
 * one binding, what a template cannot name in advance: the `data-*` and `aria-*` a caller hands on, the
 * rest props of a component. Each render's record replaces the last one's, so a name it no longer holds
 * comes off.
 *
 * The keys follow the template's own syntax: `name` is an attribute (a prop, when a component declares
 * it), `.name` a property, `?name` a boolean attribute and `@event` a listener.
 */

import { attributeText, isMapped, visitorChanged } from "./attrs.ts";
import { flushNow } from "./scheduler.ts";
import { listenerOf, type Modifier } from "./scan.ts";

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

type Component = { [REST_SET](key: string, value: unknown): boolean; [IS_PROP](key: string): boolean };

/** Assign a property: one that the element has (a declared prop, a field, an accessor, a DOM property), anything else of a
 * component among its rest props. */
export function setProperty(el: Element, key: string, value: unknown): void {
  const component = el as unknown as Partial<Component>;
  if (component[REST_SET]?.(key, value)) return;
  (el as unknown as Record<string, unknown>)[key] = value;
}

const LIVE = new Set(["value", "checked", "selected"]);

/** Attributes that are state, not what a key wrote. */
const STATE = new Set(["value", "checked", "selected", "open", "wake"]);

/** The attribute some properties write, by lower-case property name. */
const REFLECTED: Record<string, string> = { valueasnumber: "value", valueasdate: "value", classname: "class", htmlfor: "for" };

type Kind = "attr" | "prop" | "bool" | "event";

/** One entry of a record, classified: what it will do to the element. `text` is an attribute's text. */
interface Planned {
  key: string;
  name: string;
  kind: Kind;
  value: unknown;
  text: string;
  /** A listener's modifiers (`@click.prevent`), whose `name` is then the event's. */
  mods: readonly Modifier[];
}

/** What a property was before a spread first wrote it: nothing to put back (null) for a prop the component keeps, which is
 * `undefined` again when the key goes; otherwise whether the element had it, its value, and its reflected attribute. */
type PropBefore = { present: boolean; value: unknown; attribute: string | null } | null;

/** What a spread part has put on its element, to bring it up to date with the next record. */
export class SpreadState {
  /** By key as written: what it did and the last value it wrote (not for listeners). */
  private applied = new Map<string, { kind: Kind; last: unknown }>();
  /** By key as written (`@click.capture`): one type may have several, with other modifiers. */
  private listeners = new Map<string, { handler: unknown; off?: () => void }>();
  /** By attribute name: its text before a key first wrote it (null: it had none), put back when no key holds it. */
  private attributes = new Map<string, string | null>();
  /** By property name: what it was before a key first wrote it. */
  private properties = new Map<string, PropBefore>();

  /** The element as the template wrote it, when the element is a server's: its attributes, not the server's, are what a key
   * finds to put back (the server wrote the spread's own into the element). */
  private pristine: Element | null = null;
  /** Until the first record is applied to a server's element: what the visitor did to its fields is kept. */
  private adopting = false;
  /** Names that bindings before the spread in the same tag set: the template's element has no text for them, the live one has theirs. */
  private earlier: ReadonlySet<string> = new Set();

  constructor(
    private el: Element,
    /** Names a binding later in the same tag sets: they win over this spread, whenever it runs. */
    private later: ReadonlySet<string>,
    private host: unknown,
    /** Adds a handler to the delegated listener of a type, as a template's own listener on a tag is; null for a type that has none. */
    private route: (type: string, handler: { handle(event: Event): void }) => (() => void) | null,
  ) {}

  /** Take `pristine`, the element in the template, as what attributes were before any key wrote them. */
  adopt(pristine: Element, earlier: ReadonlySet<string>) {
    this.pristine = pristine;
    this.adopting = true;
    this.earlier = earlier;
    // What the server wrote that the template did not (outside the names other bindings own) is what a key of the spread wrote: it
    // is applied, and goes when the first record does not hold it. Not the state the visitor or the page's own code gives an
    // element (a field's value, an open details, a component's own attributes, the wake the writer added), which no key wrote.
    if (this.el.localName.includes("-")) return;
    const owned = new Set<string>();
    for (const name of [...earlier, ...this.later]) owned.add(name.toLowerCase()).add(REFLECTED[name.toLowerCase()] ?? name.toLowerCase());
    for (const { name, value } of [...this.el.attributes]) {
      if (owned.has(name) || STATE.has(name) || pristine.getAttribute(name) === value) continue;
      this.attributes.set(name, pristine.getAttribute(name));
      this.applied.set(name, { kind: "attr", last: value });
    }
  }

  /** An attribute's text before a key wrote it (null: it had none). */
  private before(name: string): string | null {
    return (this.pristine && !this.earlier.has(name) ? this.pristine : this.el).getAttribute(name);
  }

  set(value: unknown) {
    const record = snapshot(value);
    const planned: Planned[] = [];
    for (const [key, v] of Object.entries(record)) {
      const entry = this.classify(key, v);
      if (entry) planned.push(entry);
    }
    // A name the DOM refuses as an attribute throws before anything is changed, so a record applies whole or not at all.
    for (const { kind, name } of planned) {
      if (kind !== "attr" && kind !== "bool") continue;
      // The DOM's own check where it has one; the characters no DOM takes in a name, for one that does not check.
      if (/[\s"'<>/=\0]/.test(name)) throw new DOMException(`'${name}' is not a valid attribute name.`, "InvalidCharacterError");
      // (The DOM a server render runs on has no createAttribute.)
      this.el.ownerDocument.createAttribute?.(name);
    }
    // What the last record held and this one does not (or holds as another kind of thing) goes first, so that what
    // it put back is not taken for what a key of this record found.
    const wanted = new Map(planned.map((p) => [p.key, p.kind]));
    for (const [key, { kind }] of [...this.applied]) if (wanted.get(key) !== kind) this.release(key);
    for (const key of [...this.listeners.keys()]) if (wanted.get(key) !== "event") this.unlisten(key);
    for (const p of planned) {
      if (p.kind === "event") this.listen(p.key, p.name, p.mods, p.value);
      else if (p.kind === "prop") this.prop(p.key, p.name, p.value);
      else if (p.kind === "bool") this.bool(p.key, p.name, p.value);
      else this.attr(p.key, p.text);
    }
    this.adopting = false;
  }

  /** What an entry does, or null when it does nothing (a later binding has the name, a value that is no handler, an
   * attribute with no text). */
  private classify(key: string, value: unknown): Planned | null {
    const { name, mods } = key[0] === "@" ? listenerOf(key) : { name: bare(key), mods: [] as readonly Modifier[] };
    if (mods.length && /^@(document|window):/.test(key)) {
      throw new Error(
        `${key}: a spread's listener is on its element; bind a listener of the ${key.slice(1, key.indexOf(":"))} on the tag.`,
      );
    }
    const entry = (kind: Kind, text = ""): Planned => ({ key, name, kind, value, text, mods });
    if (key[0] === "@") {
      // A later binding wins over a name, but not over a listener: both run, as two listeners do.
      return typeof value === "function" || (isMapped(value) && "handleEvent" in (value as object)) ? entry("event") : null;
    }
    if (this.later.has(name.toLowerCase())) return null;
    if (key[0] === ".") return entry("prop");
    if (key[0] === "?") return entry("bool");
    // An attribute, or the prop of a component that declares it; an object or function is a property.
    const component = this.el as unknown as Partial<Component>;
    const mapped = isMapped(value) && /^(class|style)$/i.test(key);
    if (component[IS_PROP]?.(key) || (!mapped && (typeof value === "function" || isMapped(value)))) return entry("prop");
    const text = value === true ? "" : value === false || value === null || value === undefined ? null : attributeText(key, value);
    return text === null || (mapped && text === "") ? null : entry("attr", text);
  }

  private listen(key: string, type: string, mods: readonly Modifier[], handler: unknown) {
    const have = this.listeners.get(key);
    if (have) return void (have.handler = handler);
    // Capture and passive are options of the listener, so such a listener is its own; one that may prevent is not passive,
    // as a part's is. Any other is a handler of the delegated listener of its type where there is one, as a listener on
    // a tag is, so that `.stop` and `.prevent` come in the order the tag's do, among the handlers of the elements.
    const own = mods.includes("capture") || mods.includes("passive");
    const options: AddEventListenerOptions | undefined =
      own || mods.includes("prevent")
        ? { capture: mods.includes("capture"), passive: mods.includes("passive") ? true : mods.includes("prevent") ? false : undefined }
        : undefined;
    const entry = {
      handler: handler as unknown,
      off: undefined as (() => void) | undefined,
      /** What a template part's `handle` does; the walk of the delegated listener draws afterwards. */
      handle: (e: Event) => {
        // A key taken off the record while the event is on its way is as a listener taken off: it does not run.
        const h = entry.handler as ((e: Event) => void) | { handleEvent(e: Event): void } | null;
        if (!h) return;
        if (mods.includes("self") && e.target !== e.currentTarget) return;
        if (mods.includes("prevent")) e.preventDefault();
        if (mods.includes("stop")) e.stopPropagation();
        if (typeof h === "function") h.call(this.host, e);
        else h.handleEvent(e);
      },
    };
    const routed = own ? null : this.route(type, entry);
    if (routed) {
      entry.off = () => {
        entry.handler = null;
        routed();
      };
    } else {
      // A listener of its own draws what it changed when it is done.
      const fn = (e: Event) => {
        try {
          entry.handle(e);
        } finally {
          flushNow();
        }
      };
      this.el.addEventListener(type, fn, options);
      entry.off = () => {
        entry.handler = null;
        this.el.removeEventListener(type, fn, options);
      };
    }
    this.listeners.set(key, entry);
  }

  private unlisten(key: string) {
    this.listeners.get(key)!.off!();
    this.listeners.delete(key);
  }

  private prop(key: string, name: string, value: unknown) {
    const have = this.applied.get(key);
    if (!LIVE.has(name) && have && Object.is(have.last, value)) return;
    if (!this.properties.has(name)) this.properties.set(name, this.found(name));
    if (LIVE.has(name)) {
      // What the visitor did to a server's field before the host woke is kept, once: their event is replayed.
      const kept = this.adopting && visitorChanged(this.el, name);
      if (!kept && (this.el as unknown as Record<string, unknown>)[name] !== value) setProperty(this.el, name, value);
    } else setProperty(this.el, name, value);
    this.applied.set(key, { kind: "prop", last: value });
  }

  /** What a property is before the first write. */
  private found(name: string): PropBefore {
    const component = this.el as unknown as Partial<Component>;
    if (component[IS_PROP]?.(name) || (component[REST_SET] && !(name in this.el))) return null;
    return {
      present: name in this.el,
      value: (this.el as unknown as Record<string, unknown>)[name],
      attribute: this.before(name),
    };
  }

  private bool(key: string, name: string, value: unknown) {
    const on = !!value;
    const have = this.applied.get(key);
    if (!this.attributes.has(name)) this.attributes.set(name, this.before(name));
    if (have?.last !== on) this.el.toggleAttribute(name, on);
    this.applied.set(key, { kind: "bool", last: on });
  }

  private attr(key: string, text: string) {
    const have = this.applied.get(key);
    if (!this.attributes.has(key)) this.attributes.set(key, this.before(key));
    if (have?.last !== text) this.el.setAttribute(key, text);
    this.applied.set(key, { kind: "attr", last: text });
  }

  /** Take a key's work off the element, unless another key of the record holds the same attribute or property. */
  private release(key: string) {
    const { kind } = this.applied.get(key)!;
    this.applied.delete(key);
    const name = bare(key);
    const property = kind === "prop";
    for (const [other, entry] of this.applied) if (bare(other) === name && (entry.kind === "prop") === property) return;
    if (!property) {
      const text = this.attributes.get(name)!;
      this.attributes.delete(name);
      if (text === null) this.el.removeAttribute(name);
      else this.el.setAttribute(name, text);
      return;
    }
    const before = this.properties.get(name)!;
    this.properties.delete(name);
    const el = this.el as unknown as Record<string, unknown>;
    if (before === null) return void setProperty(this.el, name, undefined);
    if (before.present) el[name] = before.value;
    else delete el[name];
    // A property that reflects an attribute (title, lang, id) leaves it empty rather than absent when it is set back.
    if (before.attribute === null && !this.attributes.has(name)) this.el.removeAttribute(name);
  }

  dispose() {
    for (const { off } of this.listeners.values()) off!();
    this.listeners.clear();
  }
}

/** A key without its `.`, `?` or `@` prefix. */
export const bare = (key: string): string => (key[0] === "." || key[0] === "?" || key[0] === "@" ? key.slice(1) : key);
