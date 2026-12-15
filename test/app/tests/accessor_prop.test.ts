import { describe, it, expect } from "vitest";
import { flush } from "@earkeep/framework";
import { AccessorProp } from "../src/components/accessor_prop";
import { text } from "./helpers";

void AccessorProp;

type El = HTMLElement & { value: string; plain?: string; setCalls: string[]; chosen: string };

/** An element made, and given properties, before its class is defined: it upgrades when the class is. */
function early(tag: string, setup: (el: El) => void) {
  const el = document.createElement(tag) as El;
  setup(el);
  document.body.append(el);
  customElements.define(tag, class extends AccessorProp {});
  return el;
}

describe("a declared prop the class has its own accessor for", () => {
  // happy-dom does not upgrade an element made before its definition.
  it.skipIf(navigator.userAgent.includes("HappyDOM"))(
    "sets a value held on the element before the upgrade through the accessor",
    async () => {
      const el = early("x-accessor-prop-a", (e) => {
        e.value = "b";
        e.plain = "p";
        (e as unknown as Record<string, string>).fixed = "set";
      });
      await flush();
      expect(el.setCalls).toEqual(["b"]);
      expect(el.value).toBe("B");
      expect(text(el, ".chosen")).toBe("B");
      // A declared prop with no accessor of the class's own still goes to the props.
      expect(text(el, ".plain")).toBe("p");
      expect(text(el, ".fixed")).toBe("set");
      expect(Object.hasOwn(el, "value")).toBe(false);
    },
  );
});
