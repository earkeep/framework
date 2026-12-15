/**
 * What a resumable page's host scripts say and what both sides index into: the build tables (a module-level constant the
 * build emits, imported by the server and the client), the build id, the fixed event list, the 32-bit FNV-1a hash of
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

/** The kinds of a part (`k`). */
export const KIND = { text: 0, attribute: 1, property: 2, event: 3, repeat: 4, conditional: 5 } as const;

/** What the build knows and a host script indexes: the build id and four tables of strings. */
export interface BuildTables {
  /** The build id: a runtime whose id differs renders every host client-side. */
  v: number;
  /** Component tags. */
  tags: readonly string[];
  /** Attribute and property names of the dynamic parts. */
  names: readonly string[];
  /** Overlay paths. */
  overlays: readonly string[];
  /** Conditional branches, each the markup of its template as the page's parser serializes it. */
  branches: readonly string[];
}

/** The tables with their lookups, made once. */
export interface ResumeTables extends BuildTables {
  indexOf(table: "tags" | "names" | "overlays" | "branches", value: string): number | undefined;
}

/** The tables of a build, with a lookup for each. The build emits `export const tables = defineTables({...})`. */
export function defineTables(tables: BuildTables): ResumeTables {
  const lookups = {
    tags: new Map(tables.tags.map((s, i) => [s, i])),
    names: new Map(tables.names.map((s, i) => [s, i])),
    overlays: new Map(tables.overlays.map((s, i) => [s, i])),
    branches: new Map(tables.branches.map((s, i) => [s, i])),
  };
  return { ...tables, indexOf: (table, value) => lookups[table].get(value) };
}

/** 32-bit FNV-1a over the UTF-16 code units of `text`, as an unsigned integer: the hash of keys and signatures. */
export function fnv1a(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A part of a host script: one-character keys, integers and arrays and objects of them. */
export interface PartScript {
  k: number;
  a: number[];
  n?: number;
  e?: number;
  g?: number;
  f?: number;
  l?: number;
  r?: number;
  m?: number;
  w?: number | number[];
  b?: number;
  y?: number[];
  /** The parts inside each item, written once for all of them. */
  q?: PartScript[];
}

/** A host's script. */
export interface HostScript {
  v: number;
  c: number;
  s: number;
  /** The host is not described: its children are what it was given, and its element draws beside them (SSR-26). */
  u?: number;
  o?: number[];
  p: PartScript[];
}

const KEYS = new Set("vcsuopkanglefrmwybq");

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
