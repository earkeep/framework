// Slots in light DOM, as a shadow root has them. An element's template puts
// `<slot>` and `<slot name="…">` where the content it is given goes; the
// children it is given (by markup, by a parent's template, or appended
// later) are assigned as a shadow root assigns them: one with `slot="name"`
// to the first slot of that name, any other to the first slot without a
// name. A slot given nothing shows its own children, its fallback; a child
// no slot takes is held out of the page. Nodes are moved, never copied, so a
// parent template's parts among them go on updating where they now are.
//
// Light DOM has no flattened tree, so a `<slot>` left in the page would come
// between its container and the content, and every `container > child`
// rule would stop matching. So the slot leaves no element behind: it is
// replaced by two comment markers, and what it shows (the assigned nodes, or
// its fallback) goes between them, the container's own children. The slot
// element is kept out of the page as the slot's handle: it holds the
// fallback while that is not shown, `slotchange` is dispatched on it (listen
// on it through a ref), and `assignedNodes(slot)` answers for it.
//
// A slot belongs to the element whose template drew it: one an element
// passes on among another's children (re-projection) is filled by the
// element that drew it, and its markers and content then go, together,
// where the other's slots put them.
//
// An element with no `<slot>` in its templates leaves its children as they
// are, as before slots: after its rendered content.

import { SERVER_RENDER } from "./flags.ts";
import { isServerRender } from "./server_render.ts";
import { recordGiven } from "./server_protocol.ts";
import { SLOT, SLOT_END, SLOT_FALLBACK, putBack } from "./server_slots.ts";
import { renderedRange, serverDrawn, takesParts } from "./template.ts";

/** Where a slot shows what it does, once it is placed: between two markers. */
interface Placed {
  start: Comment;
  end: Comment;
  /** Showing its fallback (else what is assigned). */
  fallback: boolean;
}

const assigned = new WeakMap<HTMLSlotElement, Node[]>();
const placed = new WeakMap<HTMLSlotElement, Placed>();
/** A placed slot, by its start marker. */
const slotAt = new WeakMap<Comment, HTMLSlotElement>();
const slotsOf = new WeakMap<Element, LightSlots>();

/** What is assigned to `slot`, in order: an element's children, as
 * `HTMLSlotElement.assignedNodes()` answers in a shadow root. */
export function assignedNodes(slot: HTMLSlotElement): Node[] {
  return [...(assigned.get(slot) ?? [])];
}

/** What `host` was given for its slot `name` (the default slot without
 * one), in order: its children of that `slot`, leaving out comments and
 * blank text. Read it in `render()` to draw a part only when something is
 * given for it: before the first render it is the host's children, after
 * it what they were. */
export function given(host: Element, name = ""): Node[] {
  const nodes = slotsOf.get(host)?.nodes ?? [...host.childNodes];
  return nodes.filter((n) => {
    if (n.nodeType === 8 || (n.nodeType === 3 && !n.textContent?.trim())) return false;
    if (n instanceof HTMLSlotElement && placed.has(n)) return (n.getAttribute("slot") ?? "") === name;
    return (n instanceof Element ? (n.getAttribute("slot") ?? "") : "") === name;
  });
}

/** The nodes from `start` to `end`, both included. */
function rangeNodes(p: Placed): Node[] {
  const out: Node[] = [];
  for (let n: Node | null = p.start; n; n = n.nextSibling) {
    out.push(n);
    if (n === p.end) break;
  }
  return out;
}

/** Whether `node` is between `start` and `end`, or inside a node between them, or one of them. In
 * two trees (a range held out of the page) it is not: the order a browser gives them is arbitrary. */
function between(start: Node, end: Node, node: Node): boolean {
  const from = start.compareDocumentPosition(node);
  if (from & Node.DOCUMENT_POSITION_DISCONNECTED) return false;
  return (
    node === start ||
    node === end ||
    (!!(from & Node.DOCUMENT_POSITION_FOLLOWING) && !!(node.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING))
  );
}

/** A given node as it is in the page: a slot passed on (re-projection), once
 * placed, is its markers and what is between them. */
function expand(node: Node): Node[] {
  const p = node instanceof HTMLSlotElement ? placed.get(node) : undefined;
  return p ? rangeNodes(p) : [node];
}

/** The nodes an element was given, and the slots they go into. */
export class LightSlots {
  /** The element's own children, in order: its content to assign. */
  nodes: Node[];
  /** The slots its templates drew, placed. */
  #slots = new Set<HTMLSlotElement>();
  #observer: MutationObserver | null = null;
  #filled = false;

  /** Takes `host`'s children as they are before its first render (none
   * when they are its server-rendered drawing, about to be adopted). A
   * drawing that holds its slots is put back first: its children are then
   * what the server showed in them (server_slots.ts). */
  constructor(readonly host: HTMLElement) {
    if (SERVER_RENDER && !takesParts(host)) {
      // Resuming marks the drawing up from the host's record: what the put back takes as one.
      serverDrawn(host);
      putBack(host);
    }
    this.nodes = serverDrawn(host) ? [] : [...host.childNodes];
    slotsOf.set(host, this);
    if (SERVER_RENDER && isServerRender()) recordGiven(host, () => this.nodes.flatMap(expand));
  }

  /** Whether `node` is among this element's given content, rather than its own drawing. */
  holds(node: Node): boolean {
    for (const n of this.nodes) {
      if (n === node || n.contains(node)) return true;
      const p = n instanceof HTMLSlotElement ? placed.get(n) : undefined;
      if (p && between(p.start, p.end, node)) return true;
    }
    // A child added outside the element's rendered content, not yet assigned: under one of its own
    // children that is not part of its drawing.
    const range = renderedRange(this.host);
    let child: Node | null = node;
    while (child && child.parentNode !== this.host) child = child.parentNode;
    return !!range && !!child && !between(range[0], range[1], child);
  }

  /** The slots the element's templates drew: those placed whose markers are
   * still in its drawing, and those just drawn, which are placed now. */
  #ownSlots(): HTMLSlotElement[] {
    for (const slot of this.#slots) {
      const p = placed.get(slot);
      if (!p || !this.host.contains(p.start)) this.#slots.delete(slot);
    }
    for (const slot of this.host.querySelectorAll("slot")) {
      if (ownerOf(slot) !== this.host) continue;
      const start = document.createComment(SLOT);
      const end = document.createComment(SLOT_END);
      slot.replaceWith(start, end);
      placed.set(slot, { start, end, fallback: false });
      slotAt.set(start, slot);
      this.#slots.add(slot);
    }
    // In the order they are drawn: the first of a name takes its children.
    return [...this.#slots].sort((a, b) =>
      placed.get(a)!.start.compareDocumentPosition(placed.get(b)!.start) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
  }

  /** What each slot holds now, read off the page: a caller's part among the content has changed what is
   * between its markers since (a node gone, another in its place), and that is what goes back when the
   * slot is drawn again. A slot passed on in it stays that slot. */
  #reread(): void {
    const now = new Map<HTMLSlotElement, Node[]>();
    for (const slot of this.#slots) {
      const p = placed.get(slot);
      if (!p || p.fallback) continue;
      const nodes: Node[] = [];
      let n = p.start.nextSibling;
      for (; n && n !== p.end; n = n.nextSibling) {
        const passed = n.nodeType === 8 ? slotAt.get(n as Comment) : undefined;
        if (passed) {
          nodes.push(passed);
          n = placed.get(passed)!.end;
        } else nodes.push(n);
      }
      // Its markers taken out one by one (the slot was a part's whole drawing, now gone): nothing
      // between them to read, so it holds what it was last given.
      now.set(slot, n ? nodes : assigned.get(slot)!);
    }
    if (!now.size) return;
    const out: Node[] = [];
    const done = new Set<HTMLSlotElement>();
    for (const node of this.nodes) {
      let into: HTMLSlotElement | undefined;
      for (const slot of now.keys()) if (assigned.get(slot)?.includes(node)) into = slot;
      if (!into) out.push(node);
      else if (!done.has(into)) {
        done.add(into);
        out.push(...now.get(into)!);
      }
    }
    this.nodes = out;
  }

  /** Assign the given content to the slots as they are now drawn. A control
   * that had the focus keeps it, though moving it took it away. */
  fill(): void {
    if (!this.#filled && !this.host.querySelector("slot")) return;
    const focused = document.activeElement;
    this.#fill();
    if (focused instanceof HTMLElement && focused !== document.activeElement && focused.isConnected && this.host.contains(focused))
      focused.focus({ preventScroll: true });
  }

  #fill(): void {
    if (this.#filled) this.#reread();
    const slots = this.#ownSlots();
    if (!this.#filled) {
      this.#filled = true;
      this.#watch();
    }
    const byName = new Map<string, HTMLSlotElement>();
    for (const slot of slots) {
      const name = slot.getAttribute("name") ?? "";
      if (!byName.has(name)) byName.set(name, slot);
    }
    const groups = new Map<HTMLSlotElement, Node[]>();
    for (const node of this.nodes) {
      const slot = byName.get(node instanceof Element ? (node.getAttribute("slot") ?? "") : "");
      if (slot) {
        let list = groups.get(slot);
        if (!list) groups.set(slot, (list = []));
        list.push(node);
      } else {
        // No slot takes it: out of the page, as a shadow root renders it not. A slot passed on goes with
        // its markers and content held together, so drawn again it is found between them.
        const nodes = expand(node);
        if (nodes.length > 1) document.createDocumentFragment().append(...nodes);
        else nodes[0].parentNode?.removeChild(nodes[0]);
      }
    }
    for (const slot of slots) {
      const p = placed.get(slot)!;
      const nodes = groups.get(slot) ?? [];
      const before = assigned.get(slot) ?? [];
      const parent = p.end.parentNode!;
      if (nodes.length) {
        // The fallback back into its slot element, out of the page.
        if (p.fallback) {
          const shown = rangeNodes(p).slice(1, -1);
          slot.append(...shown);
          p.fallback = false;
        }
        // Only what is out of place moves: a node already where it goes stays.
        // The end marker follows the start, so there is always a node after it.
        let at = p.start.nextSibling!;
        for (const n of nodes.flatMap(expand)) {
          if (n === at) at = at.nextSibling!;
          else parent.insertBefore(n, at);
        }
      } else if (!p.fallback) {
        // Nothing assigned: its fallback between the markers.
        for (const n of [...slot.childNodes]) parent.insertBefore(n, p.end);
        p.fallback = true;
      }
      // The server says which slots show their fallback, so the browser takes only the rest as given.
      if (SERVER_RENDER && isServerRender()) p.start.data = p.fallback ? SLOT_FALLBACK : SLOT;
      assigned.set(slot, nodes);
      if (before.length !== nodes.length || before.some((n, i) => n !== nodes[i])) slot.dispatchEvent(new Event("slotchange"));
    }
  }

  /** Children appended to the element later are given content too. */
  #watch(): void {
    if (typeof MutationObserver === "undefined") return;
    this.#observer = new MutationObserver((records) => {
      let changed = false;
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.parentNode !== this.host || this.nodes.includes(node) || !this.holds(node)) continue;
          this.nodes.push(node);
          changed = true;
        }
      }
      if (changed) this.fill();
    });
    this.#observer.observe(this.host, { childList: true });
  }

  /** Disconnected: stop hearing it; connected again, its next render fills its slots afresh. */
  stop(): void {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#filled = false;
  }
}

/** The element whose template drew `slot`: the nearest element above it
 * whose given content does not hold it. */
function ownerOf(slot: HTMLSlotElement): Element | null {
  for (let el = slot.parentElement; el; el = el.parentElement) {
    const slots = slotsOf.get(el);
    if (!slots) continue;
    if (slots.holds(slot)) continue;
    return el;
  }
  return null;
}
