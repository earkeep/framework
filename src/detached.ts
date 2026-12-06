/** What a test container (`container()` of `@earkeep/framework/testing`) holds its overlays under where there is no
 * DOM: the few things an overlay asks of the element it is on, as a tree of its own. */
// naming-lint-ignore: a stand-in for an element, only for a container made with no document
export class DetachedElement extends EventTarget {
  localName = "div";
  className = "";
  parentNode: DetachedElement | null = null;
  readonly children: DetachedElement[] = [];
  readonly ownerDocument = {};
  append(child: DetachedElement): void {
    child.parentNode = this;
    this.children.push(child);
  }
  remove(): void {
    this.parentNode?.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  contains(other: DetachedElement | null): boolean {
    return other === this || this.children.some((c) => c.contains(other));
  }
}

/** A `div` of the document, or where there is none a detached stand-in for one. */
export function makeDiv(): HTMLElement {
  return typeof document === "undefined" ? (new DetachedElement() as unknown as HTMLElement) : document.createElement("div");
}
