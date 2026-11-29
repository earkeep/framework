// Slots in light DOM, as a shadow root has them. An element's template puts
// `<slot>` and `<slot name="…">` where the content it is given goes; the
// children it is given (by markup, by a parent's template, or appended
// later) are assigned as a shadow root assigns them: one with `slot="name"`
// to the first slot of that name, any other to the first slot without a
// name. The framework moves each assigned node into its slot, the slot
// element staying (`display: contents` by the browser's own style); a slot
// with nothing assigned shows its own children, its fallback; a child no
// slot takes is held out of the page. Nodes are moved, never copied, so a
// parent template's parts among them go on updating where they now are.
//
// A slot belongs to the element whose template drew it: a slot an element
// passes on among another's children (re-projection) is filled by the
// element that drew it, then goes where the other's slots put it.
// `slotchange` is dispatched on a slot when what is assigned to it changes,
// and `assignedNodes(slot)` stands in for the native method, which answers
// only in a shadow root.
//
// An element with no `<slot>` in its templates leaves its children as they
// are, as before slots: after its rendered content.

import { renderedRange } from "./template.ts";
import { END, START } from "./scan.ts";

const assigned = new WeakMap<HTMLSlotElement, Node[]>();
/** A slot's fallback, held out while something is assigned to it. */
const fallbacks = new WeakMap<HTMLSlotElement, Node[]>();
const slotsOf = new WeakMap<Element, LightSlots>();

/** What is assigned to `slot`, in order: an element's children, as
 * `HTMLSlotElement.assignedNodes()` answers in a shadow root. */
export function assignedNodes(slot: HTMLSlotElement): Node[] {
  return [...(assigned.get(slot) ?? [])];
}

/** The nodes an element was given, and the slots they go into. */
export class LightSlots {
  /** The element's own children, in order: its content to assign. */
  readonly nodes: Node[];
  #observer: MutationObserver | null = null;
  #filled = false;

  /** Takes `host`'s children as they are before its first render (none
   * when they are its server-rendered drawing, about to be adopted). */
  constructor(readonly host: HTMLElement) {
    const first = host.firstChild;
    const last = host.lastChild;
    const serverRendered = first !== last && first?.nodeType === 8 && (first as Comment).data === START && last?.nodeType === 8 && (last as Comment).data === END;
    this.nodes = serverRendered ? [] : [...host.childNodes];
    slotsOf.set(host, this);
  }

  /** Whether `node` is among this element's given content, rather than its own drawing. */
  holds(node: Node): boolean {
    if (this.nodes.some((n) => n === node || n.contains(node))) return true;
    // A child added outside the element's rendered content, not yet assigned.
    const range = renderedRange(this.host);
    if (!range) return false;
    let child: Node | null = node;
    while (child && child.parentNode !== this.host) child = child.parentNode;
    if (!child || child === range[0] || child === range[1]) return false;
    return !(range[0].compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING && child.compareDocumentPosition(range[1]) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  /** The slots the element's own templates drew: not one inside its given
   * content (another's, passed on to it), nor one another element drew. */
  #ownSlots(): HTMLSlotElement[] {
    return [...this.host.querySelectorAll("slot")].filter((slot) => ownerOf(slot) === this.host);
  }

  /** Assign the given content to the slots as they are now drawn. */
  fill(): void {
    const slots = this.#ownSlots();
    if (!slots.length && !this.#filled) return;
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
      } else if (node.parentNode) {
        // No slot takes it: out of the page, as a shadow root renders it not.
        node.parentNode.removeChild(node);
      }
    }
    for (const slot of slots) {
      const nodes = groups.get(slot) ?? [];
      const before = assigned.get(slot) ?? [];
      if (nodes.length) {
        if (!fallbacks.has(slot)) {
          const fallback = [...slot.childNodes].filter((n) => !nodes.includes(n));
          for (const n of fallback) slot.removeChild(n);
          fallbacks.set(slot, fallback);
        }
        // In order, each moved only when it is not where it goes.
        nodes.forEach((node, i) => {
          if (slot.childNodes[i] !== node) slot.insertBefore(node, slot.childNodes[i] ?? null);
        });
      } else {
        const fallback = fallbacks.get(slot);
        if (fallback) {
          fallbacks.delete(slot);
          slot.append(...fallback);
        }
      }
      assigned.set(slot, nodes);
      if (before.length !== nodes.length || before.some((n, i) => n !== nodes[i])) slot.dispatchEvent(new Event("slotchange", { bubbles: true }));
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
