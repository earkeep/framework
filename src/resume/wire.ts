/**
 * What a resumable page's host scripts say and what both sides index into: the build tables (the build id and the tags, a
 * module-level constant imported by the server and the client), the fixed event list, the 32-bit FNV-1a hash of
 * keys and signatures, and the shape of a host script. No imports and no DOM, so the server and the bootstrap's runtime
 * read it alike.
 */

/** The events a host script can bind, by index. The bootstrap listens for these before any code loads. */
export const EVENTS = [
  "click",
  "input",
  "change",
  "submit",
  "keydown",
  "keyup",
  "focusin",
  "focusout",
  "pointerdown",
  "pointerup",
] as const;

/** The module the server loads for its half of the tables: `export const tables = { v, tags, events }`. */
export const RESUME_TABLES_ID = "virtual:earkeep/resume-tables";
/** The browser's runtime entry in the dev server, the URL the plugin injects into the page. */
export const RESUME_DEV_URL = "/@earkeep/resume";
/** Written at the root of a client build of a server-rendering app: `{ entry, tables }`. */
export const RESUME_FILE = "earkeep-resume.json";

/** The version of what a host's record says. A build id covers it, so a record of an older format is stale, and is drawn again. */
export const WIRE_FORMAT = 2;

/** The kinds of a part (`k`). */
export const KIND = { text: 0, attribute: 1, property: 2, event: 3, repeat: 4, conditional: 5, list: 6, markup: 7 } as const;

/** What the build knows and a host script indexes: the build id, the component tags and the events its templates bind. */
export interface BuildTables {
  /** The build id: a runtime whose id differs renders every host client-side. */
  v: number;
  /** Component tags. */
  tags: readonly string[];
  /** The events the templates bind beyond `EVENTS`, sorted: the bootstrap listens for them too, and a host script indexes them after those ten.
   * A build of the plugin lists them; tables written without are as if none were bound. */
  events?: readonly string[];
  /** The ones of `events` some template binds with `.prevent`, which the bootstrap listens for without `passive` (the browser makes a
   * document listener of wheel and touch passive otherwise, and a passive one cannot prevent). Left out, every one of `events` is. */
  blocking?: readonly string[];
}

/** The tables with their lookup, made once. */
export interface ResumeTables extends BuildTables {
  events: readonly string[];
  blocking: readonly string[];
  indexOf(table: "tags", value: string): number | undefined;
}

/** An event name the bootstrap can be given: it is written into its source between quotes, split at spaces. */
export const EVENT_NAME = /^[a-z][a-z0-9_.:-]*$/i;

/** The tables of a build, with a lookup. Written as `export const tables = defineTables({ v, tags, events })`. */
export function defineTables(tables: BuildTables): ResumeTables {
  const tags = new Map(tables.tags.map((s, i) => [s, i]));
  const events = tables.events ?? [];
  const bad = [...events, ...(tables.blocking ?? [])].find((name) => !EVENT_NAME.test(name));
  if (bad !== undefined)
    throw new Error(`The event name ${JSON.stringify(bad)} cannot be listed for the head bootstrap: it must match ${EVENT_NAME}.`);
  return { ...tables, events, blocking: tables.blocking ?? events, indexOf: (_table, value) => tags.get(value) };
}

/** 32-bit FNV-1a over the UTF-16 code units of `text`, as an unsigned integer: the hash of keys and signatures. */
export function fnv1a(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * What a part says of where it is, in the units the writer counts (SSR-25): a position is a gap (the nodes between two
 * elements, counted by `g` or `r` as the elements before it) and the UTF-16 units into it, where a comment of the template
 * is one unit. Inside a range (an item, a branch) the parts are written from the range's start (`q`): the first step of a path
 * counts from the range's first element, and a position in the range's own container from the gap it starts in.
 */
export interface ItemScript {
  k: number;
  /** An event part: the index in `EVENTS`, then in the build's `events`. */
  n?: number;
  /** What the bootstrap does before any code loads for the node of an event part: 1 prevents the default, 2 stops the event, 4 only when the target is the node itself. */
  e?: number;
  /** A text part: the gap, the units into it and how many it holds (to the end of the gap when left out). */
  g?: number;
  f?: number;
  l?: number;
  /** A range: the gap it starts in, the units into it, the elements in it and the units of the gap after them (the length when it holds no element). */
  r?: number;
  m?: number;
  /** A repeat of items of the same width: the width of each (or of all), when it is not 1. */
  w?: number | number[];
  /** A repeat's keys, hashed. */
  y?: number[];
  /** Set on a range inside an implied table body (BLD-16): the server wrote it for rows a template puts straight in a table, and the
   * browser moves the rows up into the table after marking them, so the live tree is the one a client render makes. */
  b?: number;
  /** The parts inside each item, written once for all of them. */
  q?: PartScript[];
  /** The items of a list, or of a repeat whose items differ: each one is a part of its own, in the list's container. */
  i?: ItemScript[];
}

/** A part of a host script: one-character keys, integers and arrays and objects of them. */
export interface PartScript extends ItemScript {
  /** The element it is in: the steps from the host (a part of the host's own list) or from the range's first element (a part inside a range). */
  a: number[];
}

/** A host's script. */
export interface HostScript {
  v: number;
  c: number;
  s: number;
  /** The host is not described: its children are what it was given, and its element draws beside them (SSR-26). */
  u?: number;
  p: PartScript[];
  /** A closed shadow root's parts, from the root itself (no step into it), for the host's own element, which gets the root through its internals: the bootstrap cannot open the root, so `p` is empty (SSR-26). */
  o?: PartScript[];
  /** The indexes beyond the ten of the events the host binds anywhere in its drawing, ranges included: an event of the build's own
   * wakes only a host that lists it (the ten wake every host on their path). */
  t?: number[];
  /** The host's `@document:` and `@window:` listeners the bootstrap can hear (SSR-26): the host sleeps until an event one of them listens for. */
  d?: GlobalScript[];
}

/** A listener of the document or the window, on the host's record rather than on a part (no event has the host on its path). */
export interface GlobalScript {
  /** The index of the event in the bootstrap's list (the ten, then `tables.events`). */
  n: number;
  /** 1 when the listener is on the window (the document's when left out). */
  w?: number;
  /** What the bootstrap does before any code loads: 1 prevents the default of the visitor's own event. */
  e?: number;
  /** 1 when the listener is a capture one (`.capture`): it hears an event that does not bubble, and decides at capture whether it runs and prevents. */
  c?: number;
}

const KEYS = new Set("vcsupkanglefrmwyqitbod");

/** Whether `value` is a host script's JSON: only the key alphabet, and no value that is not an integer, an array or an object. */
export function wireProblem(value: unknown, at = "script"): string | null {
  if (typeof value === "number") return Number.isInteger(value) ? null : `${at} is ${value}, not an integer`;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (Array.isArray(value[i])) return `${at}[${i}] is an array in an array`;
      const problem = wireProblem(value[i], `${at}[${i}]`);
      if (problem) return problem;
    }
    return null;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (!KEYS.has(key)) return `${at} has the key "${key}", which is not in the key table`;
      const problem = wireProblem(item, `${at}.${key}`);
      if (problem) return problem;
    }
    return null;
  }
  return `${at} is ${JSON.stringify(value)}, not an integer`;
}
