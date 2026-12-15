/**
 * The tree half of preparing a template: from scanned markup to clean markup and where each part sits
 * in it. It runs at build time on parse5's tree and, for templates the Vite plugin did not compile, in
 * the browser on the DOM. Only those two callers reach it, so a build whose templates are all compiled
 * leaves it out.
 */

import { ATTR_SUFFIX, END, MARKER, SPREAD, START, type Scanned } from "./scan.ts";

/**
 * A part, in the compact form compiled templates carry: the walk index of its node (elements and
 * comments in document order), the index of its first value, and the child indexes from the root to its
 * node in the instance tree, where an empty text node follows every start marker.
 */
export type PartPlan =
  /** Child content between a `<!--[-->` and `<!--]-->` marker. */
  | [index: number, offset: number, path: number[]]
  /** Child content that is all its element holds (`<td>${x}</td>`), without markers. */
  | [index: number, offset: number, path: number[], sole: 1]
  /** An attribute binding: its name as written, and the static strings around its values. */
  | [index: number, offset: number, path: number[], name: string, statics: string[]];

export interface Plan {
  /** Markup without binding attributes, sole markers and indentation that cannot render. */
  html: string;
  parts: PartPlan[];
  /** 1 when the markup is one element: instances are clones of it, and paths start below it. */
  single: 0 | 1;
}

/** A plan with the tag of the element each part sits on (an empty string for a part of child content), one per part:
 * the build reads it to check the events bound on an element; a compiled template does not carry it. */
export interface Planned extends Plan {
  tags: string[];
  /** The element each part sits on, as the template writes it, one per part: its static attributes (names in lower case)
   * and the names its bindings are written with, in order. The build reads it to lower `bind`; a compiled template does
   * not carry it. */
  sites: PlannedElement[];
}

export interface PlannedElement {
  attrs: Record<string, string>;
  bound: string[];
}

const NO_ELEMENT: PlannedElement = { attrs: {}, bound: [] };

/** What plan() needs of a tree: the DOM's and parse5's both fit. */
export interface Tree<N> {
  nodeType(node: N): number;
  /** Of a text node or a comment. */
  data(node: N): string;
  localName(node: N): string;
  /** A snapshot of the child nodes. */
  children(node: N): readonly N[];
  /** The content of a `<template>` element. */
  content(node: N): N | null;
  attributes(node: N): readonly { name: string; value: string }[];
  removeAttribute(node: N, name: string): void;
  removeChild(parent: N, child: N): void;
  /** The markup of the root's children. */
  serialize(root: N): string;
}

/** Elements whose whitespace-only text never renders. */
const NO_TEXT = new Set(["table", "thead", "tbody", "tfoot", "tr", "colgroup", "select", "optgroup", "datalist", "head", "html"]);

const ELEMENT = 1;
const TEXT = 3;
const COMMENT = 8;

/** Plan the template `root` holds, parsed from `scanned.html`. Changes the tree. */
export function plan<N>(t: Tree<N>, root: N, scanned: Scanned): Planned {
  const isMarker = (n: N | undefined, data: string) => n !== undefined && t.nodeType(n) === COMMENT && t.data(n) === data;
  condenseWhitespace(t, root);

  // A part that is all an element holds needs no markers: the element bounds it. Not a custom element's:
  // that draws its own content among the children it is given (its slots place them), which the part
  // must leave alone.
  const sole = new Set<N>();
  const removeSoleMarkers = (parent: N) => {
    const children = t.children(parent);
    if (
      t.nodeType(parent) === ELEMENT &&
      !t.localName(parent).includes("-") &&
      children.length === 2 &&
      isMarker(children[0], START) &&
      isMarker(children[1], END)
    ) {
      t.removeChild(parent, children[0]);
      t.removeChild(parent, children[1]);
      sole.add(parent);
      return;
    }
    for (const child of children) if (t.nodeType(child) === ELEMENT) removeSoleMarkers(child);
  };
  removeSoleMarkers(root);

  // Elements and comments in document order, as a TreeWalker visits them (not into <template> content).
  const parts: PartPlan[] = [];
  const tags: string[] = [];
  const elements: PlannedElement[] = [];
  const offsets = valueOffsets(scanned);
  let index = 0;
  let nameIndex = 0;
  const path: number[] = [];
  const visit = (parent: N) => {
    let position = 0;
    for (const node of t.children(parent)) {
      path.push(position);
      const type = t.nodeType(node);
      if (type === ELEMENT) {
        const attrs = t.attributes(node);
        const bound = attrs.map((attr) => (attr.name.endsWith(ATTR_SUFFIX.toLowerCase()) ? scanned.names[nameIndex++] : null));
        const element: PlannedElement = {
          attrs: Object.fromEntries(attrs.filter((_, i) => bound[i] === null).map((a) => [a.name, a.value])),
          bound: bound.filter((n): n is string => n !== null),
        };
        attrs.forEach((attr, i) => {
          if (bound[i] === null) return;
          t.removeAttribute(node, attr.name);
          const statics = attr.value.split(MARKER);
          let name = bound[i]!;
          // A spread yields to the bindings and attributes after it in the tag, as JSX's does.
          if (name === SPREAD)
            name += attrs
              .slice(i + 1)
              .map((a, k) => bound[i + 1 + k] ?? a.name)
              .filter((n) => !n.startsWith(SPREAD))
              .map(bare)
              .join(" ");
          parts.push([index, offsets.next(statics.length - 1), [...path], name, statics]);
          tags.push(t.localName(node));
          elements.push(element);
        });
        // Its content comes after its attributes, in value order too.
        if (sole.has(node)) {
          parts.push([index, offsets.next(1), [...path], 1]);
          tags.push("");
          elements.push(NO_ELEMENT);
        }
        index++;
        visit(node);
      } else if (type === COMMENT) {
        if (t.data(node) === START) {
          parts.push([index, offsets.next(1), [...path]]);
          tags.push("");
          elements.push(NO_ELEMENT);
          // The instance has an empty text node after the marker, ready for text.
          position++;
        }
        index++;
      }
      path.pop();
      position++;
    }
  };
  visit(root);

  const top = t.children(root);
  const single = top.length === 1 && t.nodeType(top[0]) === ELEMENT ? 1 : 0;
  if (single) for (const part of parts) part[2].shift();
  return { html: t.serialize(root), parts, tags, sites: elements, single };
}

/** A binding's name as the DOM knows the attribute: without its `.`, `?` or `@`, in lower case. */
const bare = (name: string) => name.replace(/^[.?@]/, "").toLowerCase();

/** Hands out the index of each part's first value, skipping values inside comments. */
function valueOffsets(scanned: Scanned) {
  let v = 0;
  return {
    next(count: number) {
      while (scanned.kinds[v] === "ignored") v++;
      const offset = v;
      v += count;
      return offset;
    },
  };
}

/**
 * Drop the indentation of a template that cannot render: whitespace-only text with a line break at the
 * start and end of the template, and between the children of table rows, tables and selects. Elsewhere
 * whitespace stays, since between inline elements it renders as a space.
 */
function condenseWhitespace<N>(t: Tree<N>, root: N) {
  const indentation = (n: N | undefined) => n !== undefined && t.nodeType(n) === TEXT && t.data(n).includes("\n") && !t.data(n).trim();
  let top = t.children(root);
  if (indentation(top[0])) t.removeChild(root, top[0]);
  top = t.children(root);
  if (indentation(top[top.length - 1])) t.removeChild(root, top[top.length - 1]);
  const visit = (parent: N) => {
    const drop = t.nodeType(parent) === ELEMENT && NO_TEXT.has(t.localName(parent));
    for (const n of t.children(parent)) {
      if (drop && indentation(n)) t.removeChild(parent, n);
      else if (t.nodeType(n) === ELEMENT) visit(t.content(n) ?? n);
    }
  };
  visit(root);
}
