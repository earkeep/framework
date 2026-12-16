/**
 * The development check of resumable output (SSR-27): parse the page the server wrote as a browser would, find each host's
 * script, and resolve its paths the way the bootstrap does. Every path must land on the node the writer meant, the
 * signature must be the one the tree has, and the script must hold integers and one-character keys only (SSR-24).
 */
import { CustomElementRegistry, Document, Element, HTMLTemplateElement, Text, type Node } from "./dom/nodes.ts";
import { parseDocument } from "./dom/html.ts";
import { fnv1a, wireProblem, type HostScript } from "../server_protocol.ts";
import { isScript, kidsOf, signatureText, type Check, type ShadowView } from "./resume.ts";

type Parent = Element | { children: Element[]; firstChild: Node | null };

/** A host's shadow root as a browser makes it of a declarative `<template shadowrootmode>`: its content. */
function shadowOf(el: Element): { children: Element[]; firstChild: Node | null } | null {
  const first = el.firstChild;
  return first instanceof HTMLTemplateElement && first.hasAttribute("shadowrootmode") ? first.content : null;
}

/** The elements a browser leaves a parent: no resume script, and no declarative shadow root, which it turns into the shadow root itself. */
const kids = (parent: { children: Element[] }) =>
  kidsOf(parent).filter((e) => !(e instanceof HTMLTemplateElement && e.hasAttribute("shadowrootmode")));

const closedRoot = (el: Element): boolean => (el.firstChild as Element | null)?.getAttribute?.("shadowrootmode") === "closed";

const shadowView = (el: Element): ShadowView | null => {
  const root = shadowOf(el);
  return root && !closedRoot(el) ? { styles: 0, kids: kidsOf(root) } : null;
};

/** The elements that carry a script as their last child, a shadow root's first, then the light children. */
function* scripted(parent: Parent): Generator<Element> {
  for (const el of parent.children) {
    const last = el.lastChild;
    if (last instanceof Element && isScript(last)) yield el;
    const shadow = shadowOf(el);
    if (shadow) yield* scripted(shadow);
    yield* scripted(el);
  }
}

/** The bootstrap's walk: a step is an index into the elements without resume scripts, -1 the shadow root. */
function walk(start: Parent, path: number[]): Parent | undefined {
  let n: Parent | undefined = start;
  for (const step of path) n = n && (step === -1 ? (shadowOf(n as Element) ?? undefined) : kids(n)[step]);
  return n;
}

/** What a gap holds, a unit at a time: a text's UTF-16 units, and null for a comment (one unit, as the writer counts it). */
function unitsOf(parent: Parent, g: number): (string | null)[] {
  const siblings = kids(parent);
  const units: (string | null)[] = [];
  for (let n = g ? siblings[g - 1].nextSibling : parent.firstChild; n && n !== siblings[g]; n = n.nextSibling) {
    if (n instanceof Text) units.push(...n.data.split(""));
    // The host's script ends what it holds; a declarative shadow root is no node of it.
    else if (!(n instanceof Element)) units.push(null);
    else if (isScript(n)) break;
  }
  return units;
}

/** Walk the paths of the script; the problem, if any. */
function problemOf(host: Element, checks: Check[]): string | null {
  // The paths of a closed root run from the root (its content), the rest from the host.
  const from: Parent = closedRoot(host) ? shadowOf(host)! : host;
  // The element of a closed root removes the styles the server wrote before it binds its parts.
  if (from !== host)
    for (const style of [...from.children]) if (style.localName === "style" && style.hasAttribute("data-earkeep-style")) style.remove();
  for (const { path, tag, text } of checks) {
    const node = walk(from, path);
    if (!node) return `the path [${path}] leaves the tree`;
    if (tag !== undefined && !(node instanceof Element && node.localName === tag)) return `the path [${path}] does not land on a <${tag}>`;
    if (text && text.value !== "") {
      const units = unitsOf(node, text.g);
      if (!text.value.split("").every((unit, i) => units[text.f + i] === unit))
        return `the path [${path}] gap ${text.g} does not hold "${text.value}"`;
    }
  }
  return null;
}

/** Check the page `html` against what the writer meant (`hosts`, in document order). The problems, as messages. */
export function checkResume(html: string, hosts: (Check[] | null)[]): string[] {
  const doc = new Document(new CustomElementRegistry());
  parseDocument(html, doc);
  const found = [...scripted(doc)];
  if (found.length !== hosts.length) return [`${hosts.length} hosts got a script, and the parsed page has ${found.length}`];
  const problems: string[] = [];
  found.forEach((host, i) => {
    const script = JSON.parse((host.lastChild as Element).textContent!) as HostScript;
    // A host that is drawn again has a script that says so and nothing else to check.
    const problem =
      hosts[i] === null
        ? wireProblem(script)
        : (wireProblem(script) ??
          (script.s === fnv1a(signatureText(host, shadowView, kids)) ? null : "its signature is not the parsed tree's") ??
          problemOf(host, hosts[i]!));
    if (problem) problems.push(`<${host.localName}>: ${problem}`);
  });
  return problems;
}
