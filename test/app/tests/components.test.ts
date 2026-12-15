import { describe, it, expect, beforeEach } from "vitest";
import { InjectEvent } from "@earkeep/framework/di";
import { flush } from "@earkeep/framework";
import { TodoList } from "../src/todos/todo_list";
import { TodoListCompact } from "../src/todos/todo_list.variants";
import { TagChip } from "../src/ui/tag_chip";
import { Button } from "../src/ui/button";
import { CustomTagged } from "../src/components/custom_tagged";
import { ProfileCard, profileCardRenders } from "../src/components/profile_card";
import { LatePicker } from "../src/components/late_picker";
import { CounterPanel, counterPanelRenders } from "../src/components/counter_panel";
import { presenceLog, presenceFaults } from "../src/components/presence_badge_view_model";
import { captureErrors, mount, mountRoot, render, settle, text } from "./helpers";

beforeEach(() => {
  profileCardRenders.count = 0;
  counterPanelRenders.count = 0;
  presenceLog.length = 0;
});

describe("tag names and registration", () => {
  it("derives tags from class names, with the prefix (EL-6)", () => {
    expect(customElements.get("x-todo-list")).toBe(TodoList);
    expect(customElements.get("x-tag-chip")).toBe(TagChip);
    expect(customElements.get("x-todo-list-compact")).toBe(TodoListCompact);
  });

  it("allows one-word UI elements", () => {
    expect(customElements.get("x-button")).toBe(Button);
  });

  it("writes the tag into the class as static tag", () => {
    expect((TodoList as unknown as { tag: string }).tag).toBe("x-todo-list");
    expect((TagChip as unknown as { tag: string }).tag).toBe("x-tag-chip");
  });

  it("keeps a static tag set by hand", () => {
    expect((CustomTagged as unknown as { tag: string }).tag).toBe("my-custom-thing");
    expect(customElements.get("my-custom-thing")).toBe(CustomTagged);
  });

  it("defines every element without importing it", () => {
    // Nothing in this file imports these classes.
    for (const tag of [
      "x-todo-app",
      "x-todo-item",
      "x-todo-editor",
      "x-todo-title-field",
      "x-profile-card",
      "x-disclosure",
      "x-shadow-badge",
      "x-test-root",
    ]) {
      expect(customElements.get(tag), tag).toBeDefined();
    }
  });
});

describe("UI elements", () => {
  it("maps string, number and boolean attributes to props (EL-2)", () => {
    document.body.innerHTML = `<x-profile-card name="Ada" age="36" verified display-name="Countess"></x-profile-card>`;
    const card = document.body.firstElementChild!;
    expect(text(card, ".name")).toBe("Countess");
    expect(text(card, ".age")).toBe("number:36");
    expect(card.querySelector(".verified")).not.toBeNull();
  });

  it("renders once on connect, after all attributes are present (EL-4)", () => {
    document.body.innerHTML = `<x-profile-card name="Ada" age="36" verified></x-profile-card>`;
    expect(profileCardRenders.count).toBe(1);
  });

  it("re-renders when an attribute changes or is removed (EL-2)", async () => {
    document.body.innerHTML = `<x-profile-card name="Ada" age="36" verified></x-profile-card>`;
    const card = document.body.firstElementChild!;
    card.setAttribute("age", "37");
    card.removeAttribute("verified");
    await flush();
    expect(text(card, ".age")).toBe("number:37");
    expect(card.querySelector(".verified")).toBeNull();
    card.removeAttribute("age");
    await flush();
    expect(text(card, ".age")).toBe("unknown");
  });

  it("has a property for every prop, including objects and arrays (EL-1)", async () => {
    const card = mount<HTMLElement & { name: string; tags: string[]; age?: number }>("x-profile-card", (el) => {
      el.name = "Grace";
      el.tags = ["navy", "cobol"];
    });
    expect(text(card, ".name")).toBe("Grace");
    expect([...card.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["navy", "cobol"]);
    card.tags = ["compilers"];
    card.age = 85;
    await flush();
    expect([...card.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["compilers"]);
    expect(text(card, ".age")).toBe("number:85");
  });

  it("batches several prop changes into one render (RX-9)", async () => {
    const card = mount<HTMLElement & { name: string; age?: number }>("x-profile-card", (el) => (el.name = "A"));
    card.name = "B";
    card.age = 1;
    card.setAttribute("verified", "");
    await flush();
    expect(profileCardRenders.count).toBe(2);
  });

  it("keeps a prop set before the element was upgraded", () => {
    const el = document.createElement("x-profile-card") as HTMLElement & { name: string };
    el.name = "Early";
    document.body.append(el);
    expect(text(el, ".name")).toBe("Early");
  });

  // happy-dom does not upgrade an element made before its definition.
  it.skipIf(navigator.userAgent.includes("HappyDOM"))(
    "keeps accessors set before the element's module loaded, in the order set (EL-3, SSR-16)",
    async () => {
      // A tag of its own, defined only after the host has set it up, as an
      // element whose module comes in late (a lazy template's) is.
      const el = document.createElement("x-late-picker-upgraded") as HTMLElement & { options: string[]; value: string; note: string };
      el.options = ["a", "b", "c"];
      el.value = "b";
      // A property the class has no setter for stays as it was set.
      el.note = "kept";
      document.body.append(el);
      customElements.define("x-late-picker-upgraded", class extends LatePicker {});
      await flush();
      expect(el.value).toBe("b");
      expect(text(el, ".chosen")).toBe("b");
      expect(el.querySelectorAll("li").length).toBe(3);
      expect(Object.hasOwn(el, "note") && el.note).toBe("kept");
    },
  );

  it("reports what happened with ordinary DOM events", () => {
    const removed: string[] = [];
    document.body.innerHTML = `<x-tag-chip label="urgent" removable></x-tag-chip>`;
    document.body.addEventListener("remove", (e) => removed.push((e.target as Element).localName));
    document.body.querySelector("button")!.click();
    expect(removed).toEqual(["x-tag-chip"]);
  });

  it("can keep local state in the element (EL-5)", async () => {
    document.body.innerHTML = `<x-disclosure summary="More"></x-disclosure>`;
    const el = document.body.firstElementChild!;
    const toggles: boolean[] = [];
    el.addEventListener("toggle-open", (e) => toggles.push((e as CustomEvent).detail));
    expect(el.querySelector(".body")).toBeNull();
    el.querySelector("button")!.click();
    await flush();
    expect(text(el, ".body")).toBe("Details");
    el.querySelector("button")!.click();
    await flush();
    expect(el.querySelector(".body")).toBeNull();
    expect(toggles).toEqual([true, false]);
  });

  it("renders into light DOM by default (EL-8)", () => {
    document.body.innerHTML = `<x-tag-chip label="a"></x-tag-chip>`;
    const chip = document.body.firstElementChild!;
    expect(chip.shadowRoot).toBeNull();
    expect(text(chip, ".tag")).toBe("a");
  });

  it("renders into a shadow root with adopted styles when static shadow is set (SL-8)", () => {
    document.body.innerHTML = `<x-shadow-badge text="new"></x-shadow-badge>`;
    const badge = document.body.firstElementChild!;
    expect(badge.shadowRoot).not.toBeNull();
    expect(badge.querySelector("span")).toBeNull();
    expect(text(badge.shadowRoot!, "span")).toBe("new");
    expect(badge.shadowRoot!.adoptedStyleSheets).toHaveLength(1);
  });

  it("re-renders when the same element is moved", async () => {
    document.body.innerHTML = `<div id="a"><x-tag-chip label="a"></x-tag-chip></div><div id="b"></div>`;
    const chip = document.querySelector("x-tag-chip") as HTMLElement & { label: string };
    document.getElementById("b")!.append(chip);
    chip.label = "moved";
    await flush();
    expect(text(chip, ".tag")).toBe("moved");
    expect(chip.querySelectorAll(".tag")).toHaveLength(1);
  });
});

describe("view elements", () => {
  it("gets its ViewModel from the container above it and re-renders on change (VW-1, VW-4)", async () => {
    const root = mountRoot();
    const panel = mount("x-counter-panel", undefined, root);
    expect(text(panel, ".count")).toBe("0");
    panel.querySelector("button")!.click();
    panel.querySelector("button")!.click();
    await flush();
    expect(text(panel, ".count")).toBe("2");
    expect(text(panel, ".doubled")).toBe("4");
  });

  it("gets the same ViewModel back when it is remounted (VW-5)", async () => {
    const root = mountRoot();
    const panel = mount("x-counter-panel", undefined, root);
    const token = "@earkeep/framework/test/app/src/components/counter_panel#CounterPanelViewModel" as never;
    const first = new InjectEvent<object>(token, panel);
    panel.dispatchEvent(first);
    panel.querySelector("button")!.click();
    panel.remove();
    await settle();
    const again = mount("x-counter-panel", undefined, root);
    const second = new InjectEvent<object>(token, again);
    again.dispatchEvent(second);
    expect(second.instance).toBeDefined();
    expect(second.instance).toBe(first.instance);
    expect(text(again, ".count")).toBe("1");
  });

  it("shares the ViewModel between elements in the same container", async () => {
    const root = mountRoot();
    const a = mount("x-counter-panel", undefined, root);
    const b = mount("x-counter-panel", undefined, root);
    a.querySelector("button")!.click();
    await flush();
    expect(text(b, ".count")).toBe("1");
  });

  it("gets a separate ViewModel in a separate container", async () => {
    const a = mount("x-counter-panel", undefined, mountRoot());
    const b = mount("x-counter-panel", undefined, mountRoot());
    a.querySelector("button")!.click();
    await flush();
    expect(text(b, ".count")).toBe("0");
  });

  it("resolves across shadow roots, because InjectEvent is composed (SL-9)", () => {
    const root = mountRoot();
    const frame = mount("x-shadow-frame", undefined, root);
    expect(text(frame.shadowRoot!, "h2")).toBe("Framed");
    expect(text(frame.shadowRoot!.querySelector("x-counter-panel"), ".count")).toBe("0");
  });

  it("handles a click inside a shadow root once (SL-9)", async () => {
    const root = mountRoot();
    const frame = mount("x-shadow-frame", undefined, root);
    const panel = frame.shadowRoot!.querySelector("x-counter-panel")!;
    panel.querySelector("button")!.click();
    await flush();
    expect(text(panel, ".count")).toBe("1");
  });

  it("uses its props in render, and a ViewModel created for it from its props (VW-3)", async () => {
    const root = mountRoot();
    root.innerHTML = `<x-page-heading heading="Hello" level="2"></x-page-heading><x-page-heading heading="World"></x-page-heading>`;
    const [first, second] = root.querySelectorAll("x-page-heading");
    expect(text(first, "h1")).toBe("Hello");
    expect(first.querySelector("h1")!.getAttribute("data-level")).toBe("2");
    expect(text(first, "p")).toBe("about hello");
    expect(text(second, "p")).toBe("about world");
    first.setAttribute("heading", "Changed");
    await flush();
    expect(text(first, "h1")).toBe("Changed");
    expect(text(first, "p")).toBe("about changed");
    expect(text(second, "p")).toBe("about world");
  });

  it("calls connected() when the first element using a ViewModel connects, disconnected() after the last (LC-12)", async () => {
    const root = mountRoot();
    const a = mount("x-presence-badge", undefined, root);
    const b = mount("x-presence-badge", undefined, root);
    expect(presenceLog).toEqual(["connected"]);
    await flush();
    expect(text(a)).toBe("online");
    a.remove();
    await settle();
    expect(presenceLog).toEqual(["connected"]);
    b.remove();
    await settle();
    expect(presenceLog).toEqual(["connected", "aborted", "disconnected"]);
  });

  it("reports an abort listener that throws and still calls disconnected()", async () => {
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => (errors.push(e.error), e.preventDefault());
    window.addEventListener("error", onError);
    presenceFaults.abort = true;
    try {
      const root = mountRoot();
      const a = mount("x-presence-badge", undefined, root);
      await settle();
      a.remove();
      await settle();
    } finally {
      presenceFaults.abort = false;
      window.removeEventListener("error", onError);
    }
    expect(presenceLog).toEqual(["connected", "aborted", "disconnected"]);
    expect(errors.map((e) => (e as Error).message)).toEqual(["abort listener failed"]);
  });

  it("fails to connect, naming the element, when nothing provides its ViewModel (VW-2)", () => {
    const errors = captureErrors(() => mount("x-counter-panel"));
    expect(String(errors[0])).toMatch(/x-counter-panel/);
    expect(String(errors[0])).toMatch(/CounterPanelViewModel/);
  });

  it("can be rendered with a mock ViewModel", async () => {
    const vm = {
      count: 5,
      doubled: 10,
      increment() {
        this.count++;
        this.doubled = this.count * 2;
      },
    };
    const el = render(CounterPanel, vm);
    expect(text(el, ".count")).toBe("5");
    el.querySelector("button")!.click();
    await flush();
    expect(text(el, ".count")).toBe("6");
    expect(text(el, ".doubled")).toBe("12");
    expect(vm.count).toBe(6);
  });

  it("updates a view once for several changes made together (RX-9)", async () => {
    const vm = { count: 0, doubled: 0, increment() {} };
    const panel = render(CounterPanel, vm);
    const updates: MutationRecord[] = [];
    const observer = new MutationObserver((records) => updates.push(...records));
    observer.observe(panel.querySelector(".count")!, { characterData: true, subtree: true, childList: true });
    vm.count = 1;
    vm.count = 2;
    vm.count = 3;
    await flush();
    await Promise.resolve();
    observer.disconnect();
    expect(text(panel, ".count")).toBe("3");
    expect(updates).toHaveLength(1);
  });

  it("applies what an event handler changed before the event ends (TPL-8)", () => {
    const root = mountRoot();
    const panel = mount("x-counter-panel", undefined, root);
    panel.querySelector("button")!.click();
    expect(text(panel, ".count")).toBe("1");
  });

  it("updates only the parts that read changed data, without calling render() again", async () => {
    const root = mountRoot();
    const panel = mount("x-counter-panel", undefined, root);
    const renders = counterPanelRenders.count;
    panel.querySelector("button")!.click();
    await flush();
    expect(text(panel, ".count")).toBe("1");
    expect(text(panel, ".doubled")).toBe("2");
    expect(counterPanelRenders.count).toBe(renders);
  });
});

describe("InjectEvent", () => {
  it("is a synchronous, bubbling, composed event answered by the nearest container (DI-13)", () => {
    const root = mountRoot();
    const probe = mount("div", undefined, root);
    const event = new InjectEvent<{ count: number }>(
      "@earkeep/framework/test/app/src/components/counter_panel#CounterPanelViewModel" as never,
      probe,
    );
    expect(InjectEvent.type).toBe("earkeep:inject");
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
    probe.dispatchEvent(event);
    expect(event.instance?.count).toBe(0);
  });

  it("is not answered outside any container", () => {
    const probe = mount("div");
    const event = new InjectEvent("@earkeep/framework/test/app/src/components/counter_panel#CounterPanelViewModel" as never, probe);
    probe.dispatchEvent(event);
    expect(event.instance).toBeUndefined();
  });
});

describe("abstract bases of elements", () => {
  it("are not defined as elements, while elements extending them are, with the base's props and state", async () => {
    expect(customElements.get("x-base-counter-chip")).toBeUndefined();
    const el = mount("x-counter-chip", (e) => e.setAttribute("label", "Likes"));
    expect(el.querySelector("button")!.textContent).toBe("Likes: 0");
    el.querySelector("button")!.click();
    await settle();
    expect(el.querySelector("button")!.textContent).toBe("Likes: 1");
  });
});
