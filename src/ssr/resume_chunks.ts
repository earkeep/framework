/**
 * Chunks of a resumable page (SSR-35): the page is cut after each child of `<body>` that holds a host, so that a chunk
 * carries whole hosts, each with its script as last child, and the state of the models those hosts made travels with them
 * (`earkeep-state`, `earkeep-state-2`, ...). A browser parsing the first chunk wakes its hosts while the next is in flight.
 *
 * The render has finished before the page is cut (SSR-20): this is about what the browser can do while it reads, not about
 * the server sending sooner.
 */
import { Element, shadowOf, type Document, type Node } from "./dom/nodes.ts";
import { overlayPathOf } from "../server_protocol.ts";
import { isScript } from "./resume.ts";

/** The comment that stands between chunks in the serialized page, one a render: nothing the page holds can be taken for it. */
const cut = () => `earkeep-chunk-${Math.random().toString(36).slice(2)}`;

const STATE = "earkeep-state";

/** Whether `node`'s tree, shadow roots included, holds a host script. */
function holdsHost(node: Node): boolean {
  const shadow = node instanceof Element ? shadowOf(node) : null;
  if (shadow && holdsHost(shadow)) return true;
  for (const child of node.childNodes) if (child instanceof Element && (isScript(child) || holdsHost(child))) return true;
  return false;
}

/** The overlay paths of the overlays `el` and the elements under it made, shadow roots included. */
function overlaysIn(el: Element, out: Set<string>) {
  const path = overlayPathOf(el);
  if (path !== undefined) out.add(path);
  for (const root of [shadowOf(el), el]) {
    if (root) for (const child of root.childNodes) if (child instanceof Element) overlaysIn(child, out);
  }
}

/**
 * Put cuts between the chunks of the page, and split the state script among them: a model's state goes with the first chunk
 * that holds an element of the overlay that made it, and the state of an overlay no chunk holds goes with the first.
 */
export function cutChunks(doc: Document): string {
  const body = doc.body!;
  // The state is written again, split, after the chunks it belongs to.
  const mark = cut();
  let script = doc.getElementById(STATE);
  let state: Record<string, unknown> = {};
  try {
    state = JSON.parse(script?.textContent || "{}");
  } catch {
    // Not state: left where it is, for the browser to ignore as it would anyway.
    script = null;
  }
  // A group ends with the child that holds a host: the state follows that child, and what trails the last host stays with it.
  const groups: Node[][] = [];
  const anchors: Node[] = [];
  let group: Node[] = [];
  for (const child of [...body.childNodes]) {
    if (child === script) continue;
    group.push(child);
    if (child instanceof Element && holdsHost(child)) {
      groups.push(group);
      anchors.push(child);
      group = [];
    }
  }
  if (!anchors.length) return mark;
  script?.parentNode!.removeChild(script);
  const taken = groups.map((nodes) => {
    const paths = new Set<string>();
    for (const node of nodes) {
      if (node instanceof Element) overlaysIn(node, paths);
    }
    return paths;
  });
  const share: Record<string, unknown>[] = groups.map(() => ({}));
  for (const [key, value] of Object.entries(state)) {
    const path = key.slice(0, key.indexOf("::"));
    const owner = Math.max(
      0,
      taken.findIndex((paths) => paths.has(path)),
    );
    share[owner][key] = value;
  }
  // The chunks that hold state number it one after the other, so that the browser finds them by counting.
  let written = 0;
  groups.forEach((_, i) => {
    let last = anchors[i];
    if (Object.keys(share[i]).length) {
      const el = doc.createElement("script");
      el.setAttribute("type", "application/json");
      el.setAttribute("id", ++written === 1 ? STATE : `${STATE}-${written}`);
      el.textContent = JSON.stringify(share[i]).replace(/</g, "\\u003c");
      body.insertBefore(el, last.nextSibling);
      last = el;
    }
    if (i < groups.length - 1) body.insertBefore(doc.createComment(mark), last.nextSibling);
  });
  return mark;
}

/** The chunks of a page cut by `cutChunks`, as markup. */
export const chunksOf = (html: string, mark: string): string[] => html.split(`<!--${mark}-->`);
