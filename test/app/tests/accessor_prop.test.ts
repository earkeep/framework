import { describe, it, expect } from "vitest";
import { InjectEvent } from "@earkeep/framework/di";
import { flush, provide } from "@earkeep/framework";
import { mock } from "@earkeep/framework/testing";
import { AccessorProp } from "../src/accessors/accessor_prop";
import { PageHeading } from "../src/components/page_heading";
import { text } from "./helpers";

void AccessorProp;
void PageHeading;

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

  // happy-dom does not upgrade an element made before its definition.
  it.skipIf(navigator.userAgent.includes("HappyDOM"))(
    "keeps the value pending for an element that is not in the page, until it connects",
    async () => {
      const el = document.createElement("x-accessor-prop-b") as El;
      el.value = "b";
      customElements.define("x-accessor-prop-b", class extends AccessorProp {});
      customElements.upgrade(el);
      await flush();
      await new Promise((r) => setTimeout(r));
      expect(el.setCalls).toEqual([]);
      document.body.append(el);
      await flush();
      expect(el.setCalls).toEqual(["b"]);
      expect(el.value).toBe("B");
    },
  );

  // happy-dom does not upgrade an element made before its definition.
  it.skipIf(navigator.userAgent.includes("HappyDOM"))("sets it after setup, so a setter may read this.vm", async () => {
    // A subclass with its own setter for the declared `heading` prop, which reads the ViewModel.
    class Late extends PageHeading {
      shown = "";
      get heading(): string {
        return this.shown;
      }
      set heading(v: string) {
        this.shown = `${(this as unknown as { vm: { subtitle: string } }).vm.subtitle}${v}`;
      }
    }
    const host = document.createElement("div");
    document.body.append(host);
    const el = document.createElement("x-accessor-host-late") as HTMLElement & { heading: string; shown: string };
    el.heading = "v";
    provide(host, Late, mock({ subtitle: "vm:" }));
    customElements.define("x-accessor-host-late", Late);
    host.append(el);
    await flush();
    expect(el.shown).toBe("vm:v");
  });

  // happy-dom does not upgrade an element made before its definition.
  it.skipIf(navigator.userAgent.includes("HappyDOM"))("waits for a ViewModel that is still on its way, then sets it", async () => {
    class Slow extends PageHeading {
      shown = "";
      get heading(): string {
        return this.shown;
      }
      set heading(v: string) {
        this.shown = `${(this as unknown as { vm: { subtitle: string } }).vm.subtitle}${v}`;
      }
    }
    const host = document.createElement("div");
    document.body.append(host);
    let resolve!: (vm: object) => void;
    host.addEventListener(InjectEvent.type, (e) => {
      const event = e as InjectEvent;
      event.handled = true;
      event.pending = new Promise((r) => (resolve = r)) as never;
      e.stopPropagation();
    });
    const el = document.createElement("x-accessor-host-slow") as HTMLElement & { heading: string; shown: string };
    el.heading = "v";
    customElements.define("x-accessor-host-slow", Slow);
    host.append(el);
    await flush();
    expect(el.shown).toBe("");
    resolve({ subtitle: "late:" });
    await new Promise((r) => setTimeout(r));
    expect(el.shown).toBe("late:v");
  });
});
