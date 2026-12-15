/** Parsing HTML into the server DOM (with parse5) and serializing it back, shadow roots as declarative shadow DOM. */
import { defaultTreeAdapter, parse, parseFragment as parseFragment5, type DefaultTreeAdapterMap } from "parse5";
import {
  createElement,
  Document,
  DocumentFragment,
  Element,
  HTMLTemplateElement,
  nodeDocument,
  shadowOf,
  Text,
  Comment,
  type Node,
  type ParentNode,
} from "./nodes.ts";

type P5Parent = DefaultTreeAdapterMap["parentNode"];
type P5Element = DefaultTreeAdapterMap["element"];

/** Build parse5's children of `from` into `into`. Elements are created to upgrade later, as a parser does. */
function build(from: P5Parent, into: Node, doc: Document) {
  for (const child of from.childNodes) {
    if (child.nodeName === "#text") into.appendChild(doc.createTextNode((child as DefaultTreeAdapterMap["textNode"]).value));
    else if (child.nodeName === "#comment") into.appendChild(doc.createComment((child as DefaultTreeAdapterMap["commentNode"]).data));
    else if ("tagName" in child) {
      const el = createElement(doc, child.tagName, child.namespaceURI, false);
      for (const a of child.attrs) el.setAttribute(a.prefix ? `${a.prefix}:${a.name}` : a.name, a.value);
      if (el instanceof HTMLTemplateElement)
        build(defaultTreeAdapter.getTemplateContent(child as DefaultTreeAdapterMap["template"]), el.content, el.content.ownerDocument!);
      else build(child, el, doc);
      into.appendChild(el);
    }
  }
}

/** Parse a whole page into `doc`, which holds nothing yet. The doctype is dropped: pages are written as HTML. */
export function parseDocument(html: string, doc: Document) {
  build(parse(html), doc, doc);
}

/** Parse markup as the content of `context`, as `innerHTML` does. */
export function parseFragment(html: string, context: Element): DocumentFragment {
  const doc = nodeDocument(context);
  const fragment = doc.createDocumentFragment();
  const parsed = parseFragment5(
    defaultTreeAdapter.createElement(context.localName, context.namespaceURI as never, []) as P5Element,
    html,
    {},
  );
  build(parsed, fragment, doc);
  return fragment;
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW = new Set(["style", "script", "xmp", "iframe", "noembed", "noframes", "plaintext", "noscript"]);

const NEWLINE_DROPPED = new Set(["pre", "textarea", "listing"]);

const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&nbsp;");
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/ /g, "&nbsp;");

export interface SerializeOptions {
  /** Write shadow roots, open and closed, as declarative shadow DOM, their adopted stylesheets as `<style>`. */
  shadowRoots?: boolean;
  /** Leave these elements out. */
  strip?: ReadonlySet<Node>;
}

export function serializeChildren(parent: ParentNode, options: SerializeOptions = {}): string {
  const from = parent instanceof HTMLTemplateElement ? parent.content : parent;
  const raw = parent instanceof Element && RAW.has(parent.localName);
  let out = "";
  for (let n = from.firstChild; n; n = n.nextSibling) {
    if (n instanceof Text) out += raw ? n.data : escapeText(n.data);
    else if (n instanceof Comment) out += `<!--${n.data}-->`;
    // Children are text, comments and elements.
    else out += serializeElement(n as Element, options);
  }
  // A parser drops one newline right after these start tags, so one that is content is written twice.
  return parent instanceof Element && NEWLINE_DROPPED.has(parent.localName) && out.startsWith("\n") ? `\n${out}` : out;
}

export function serializeElement(el: Element, options: SerializeOptions = {}): string {
  if (options.strip?.has(el)) return "";
  const name = el.localName;
  (el as { choose?: () => void }).choose?.();
  let out = `<${name}`;
  for (const a of el.attributes) out += a.value === "" ? ` ${a.name}` : ` ${a.name}="${escapeAttr(a.value)}"`;
  out += ">";
  if (VOID.has(name) && el.namespaceURI === "http://www.w3.org/1999/xhtml") return out;
  const root = options.shadowRoots ? shadowOf(el) : null;
  if (root) {
    out += `<template shadowrootmode="${root.mode}"${root.delegatesFocus ? " shadowrootdelegatesfocus" : ""}>`;
    for (const sheet of root.adoptedStyleSheets) {
      const css = Array.from(sheet.cssRules, (r) => r.cssText).join("\n");
      out += `<style data-earkeep-style>${css.replace(/<\/(style)/gi, "<\\/$1")}</style>`;
    }
    out += `${serializeChildren(root, options)}</template>`;
  }
  return `${out}${serializeChildren(el, options)}</${name}>`;
}

/** The whole page, with its doctype. */
export function serializeDocument(doc: Document, options: SerializeOptions = {}): string {
  const root = doc.documentElement;
  return `<!DOCTYPE html>${root ? serializeElement(root, options) : ""}`;
}
