/** Plans templates at build time on parse5's tree, which is the tree a browser builds from the same markup. */

import { parseFragment, serialize, type DefaultTreeAdapterMap } from "parse5";
import { plan, type Planned, type Tree } from "../plan.ts";
import type { Scanned } from "../scan.ts";

type Node = DefaultTreeAdapterMap["node"];
type ParentNode = DefaultTreeAdapterMap["parentNode"];
type Element = DefaultTreeAdapterMap["element"];
type Template = DefaultTreeAdapterMap["template"];
type Comment = DefaultTreeAdapterMap["commentNode"];

const isElement = (n: Node): n is Element => "tagName" in n;

/** plan() asks each node only what its kind has, as the DOM's adapter (template.ts) assumes too: data of
 * text and comments, names and attributes of elements, children of parents. */
const tree: Tree<Node> = {
  nodeType: (n) => (isElement(n) ? 1 : n.nodeName === "#text" ? 3 : n.nodeName === "#comment" ? 8 : 0),
  data: (n) => ("value" in n ? n.value : (n as Comment).data),
  localName: (n) => (n as Element).tagName,
  children: (n) => [...(n as ParentNode).childNodes],
  content: (n) => (isElement(n) && n.tagName === "template" ? (n as Template).content : null),
  attributes: (n) => (n as Element).attrs.map((a) => ({ name: a.name, value: a.value })),
  removeAttribute: (n, name) => {
    const element = n as Element;
    element.attrs = element.attrs.filter((a) => a.name !== name);
  },
  removeChild: (parent, child) => {
    const siblings = (parent as ParentNode).childNodes;
    siblings.splice(siblings.indexOf(child as never), 1);
  },
  serialize: (root) => serialize(root as ParentNode),
};

/** A <template> to parse in: the context template.innerHTML parses its markup in, so tables parse the same. */
let context: Element | null = null;

export function planMarkup(scanned: Scanned): Planned {
  context ??= parseFragment("<template></template>").childNodes[0] as Element;
  const root = parseFragment(context, scanned.html, {}) as unknown as Node;
  return plan(tree, root, scanned);
}
