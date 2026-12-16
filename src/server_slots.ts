// A light-DOM host's slots in a server's drawing. The server draws a slot as
// the browser does (slots.ts): two comment markers, and between them what
// the host was given for it, or the slot's fallback, whose start marker says
// so. The browser cannot adopt such a drawing as it is: the host's template
// has a `<slot>` where the page has markers, and the given nodes are not the
// host's to draw. So a host whose drawing holds its own slots is put back as
// a fresh element has it: its children are the nodes it was given, as the
// server placed them, with their identity, and it draws again around them.

import { recordOf } from "./resume/client.ts";
import { END, START } from "./scan.ts";

/** The markers around what a slot shows, as slots.ts places them. */
export const SLOT = "slot";
export const SLOT_END = "/slot";
/** The start marker of a slot that shows its fallback, as a server render writes it. */
export const SLOT_FALLBACK = "slot fallback";

const isStart = (n: Node) => n.nodeType === 8 && ((n as Comment).data === SLOT || (n as Comment).data === SLOT_FALLBACK);

/** Whether `el`'s children are a drawing of its own: they start and end with the markers of one. */
function drawing(el: Element): boolean {
  const first = el.firstChild;
  const last = el.lastChild;
  return (
    !!first &&
    first !== last &&
    first.nodeType === 8 &&
    (first as Comment).data === START &&
    last!.nodeType === 8 &&
    (last as Comment).data === END
  );
}

/** Whether a host nested in a drawing drew itself there: its drawing has its markers (made as it resumed) or, before it has
 * resumed (a host upgrades after the one that holds it), its script describes one. A host sent as it was given (`u`) drew nothing. */
function drewItself(el: Element): boolean {
  if (drawing(el)) return true;
  // A shadow host's light children are what its parent gave it, this element's own slots among them, not a drawing.
  // (The browser's parser has attached its declarative root already; a document fragment built from the markup has not.)
  if (el.shadowRoot || [...el.children].some((c) => c.localName === "template" && c.hasAttribute("shadowrootmode"))) return false;
  const record = recordOf(el);
  // Anything the server described drew its children (a stale one, record 0, is drawn again), but a host sent as it was given (`u`).
  return record !== undefined && !(record && record.u);
}

/** The nodes after `start` up to its own end marker: a slot passed on inside it, markers and all, is among them. */
function inside(start: Comment): Node[] {
  const nodes: Node[] = [];
  let depth = 1;
  for (let n = start.nextSibling; n; n = n.nextSibling) {
    if (isStart(n)) depth++;
    else if (n.nodeType === 8 && (n as Comment).data === SLOT_END && --depth === 0) break;
    nodes.push(n);
  }
  return nodes;
}

/** The start markers of the slots drawn by the host whose drawing `nodes` are: those in it, and those it passed on
 * to the hosts it drew, found in what each of them shows as given. A nested host's own slots and fallbacks are its own. */
function slotsIn(nodes: Iterable<Node>, out: Comment[]): void {
  const list = [...nodes];
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (isStart(n)) {
      // What it shows was given from above (or is its fallback): not drawn here.
      out.push(n as Comment);
      i += inside(n as Comment).length + 1;
      continue;
    }
    if (n.nodeType !== 1) continue;
    const el = n as Element;
    if (el.localName.includes("-") && drewItself(el)) {
      const theirs: Comment[] = [];
      slotsIn(el.childNodes, theirs);
      for (const start of theirs) if (start.data === SLOT) slotsIn(inside(start), out);
    } else slotsIn(el.childNodes, out);
  }
}

/** Put `host` back as a fresh element has it when its server drawing holds slots of its own: its children become what
 * it was given (what those slots show, but a fallback), and it draws again. Returns whether it did. */
export function putBack(host: Element): boolean {
  if (!drawing(host)) return false;
  const starts: Comment[] = [];
  slotsIn(host.childNodes, starts);
  if (!starts.length) return false;
  host.replaceChildren(...starts.flatMap((start) => (start.data === SLOT ? inside(start) : [])));
  return true;
}
