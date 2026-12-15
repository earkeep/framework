/**
 * Listener modifiers (`@click.prevent.stop`, TPL-27): what each does at run time, for the delegated types (one listener
 * per type on the root) and for the others, and that `.capture` and `.passive` leave delegation. Capture order, passive
 * listeners and propagation across a delegated root are real browser behavior, so the browser project is the one that
 * checks them; the happy-dom project runs the same code for the parts that do not need it.
 */
import { describe, it, expect, afterEach } from "vitest";
import { html, render, unrender } from "../../../src/template.ts";
import { spread } from "../../../src/spread.ts";
import { scan, ScanError, splitModifiers } from "../../../src/scan.ts";

import { type Template } from "../../../src/template.ts";
import { TemplateHost } from "../src/templates/template_host";
import { render as renderHost } from "./helpers";

/** A view element drawing a template over `state`; changing `state` re-renders it. */
function shown<S extends object>(state: S, template: (s: S) => Template) {
  const vm = Object.assign(state, {
    render(this: S) {
      return template(this);
    },
  });
  return { el: renderHost(TemplateHost, vm), vm };
}

const inBrowser = !navigator.userAgent.includes("HappyDOM");
/** Delegated types go through one listener on the document, as in an app. */
const options = { host: null, delegate: document as Node };

function box() {
  const el = document.createElement("div");
  document.body.append(el);
  return el;
}

afterEach(() => document.body.replaceChildren());

describe("reading modifiers (TPL-27)", () => {
  it("splits a listener's name from its modifiers, in any order", () => {
    expect(splitModifiers("@click")).toEqual({ name: "@click", mods: [] });
    expect(splitModifiers("@click.prevent.stop")).toEqual({ name: "@click", mods: ["prevent", "stop"] });
    expect(splitModifiers("@document:pointerdown.capture.self")).toEqual({ name: "@document:pointerdown", mods: ["capture", "self"] });
    expect(splitModifiers("click$stop", "$")).toEqual({ name: "click", mods: ["stop"] });
  });

  it("refuses an unknown, repeated, empty or capitalised modifier, and passive with prevent", () => {
    expect(() => splitModifiers("@click.enter")).toThrow(
      /"\.enter" is no listener modifier.*\.prevent, \.stop, \.self, \.capture, \.passive/,
    );
    expect(() => splitModifiers("@click.once")).toThrow(/"\.once" is no listener modifier/);
    expect(() => splitModifiers("@click.Prevent")).toThrow(/is no listener modifier/);
    expect(() => splitModifiers("@click.")).toThrow(/an empty one is no listener modifier/);
    expect(() => splitModifiers("@click.stop.stop")).toThrow(/"\.stop" is written twice/);
    expect(() => splitModifiers("@wheel.passive.prevent")).toThrow(/"\.passive" and "\.prevent" do not go together/);
    expect(() => splitModifiers("click$stop$stop", "$")).toThrow(/"\$stop" is written twice/);
  });

  it("makes each of those an error of the scanner, and a modifier on anything but a listener", () => {
    expect(() => scan(["<a @click.enter=", "></a>"])).toThrow(ScanError);
    expect(() => scan(["<a @click.stop.stop=", "></a>"])).toThrow(/written twice/);
    expect(() => scan(["<a class.prevent=", "></a>"])).toThrow(/belong on a listener/);
    expect(() => scan(["<a .items.stop=", "></a>"])).toThrow(/belong on a listener/);
    expect(scan(["<a @click.prevent.stop=", " @document:keydown.capture=", "></a>"]).names).toEqual([
      "@click.prevent.stop",
      "@document:keydown.capture",
    ]);
    // Not bound, so not a listener: left as markup.
    expect(() => scan(['<a @click.enter="x"></a>'])).not.toThrow();
  });
});

describe(".prevent, .stop and .self (TPL-27)", () => {
  it("calls preventDefault() before the handler, on a delegated and on a direct listener", () => {
    const el = box();
    const seen: boolean[] = [];
    const record = (e: Event) => seen.push(e.defaultPrevented);
    render(html`<a @click.prevent=${record}>x</a><i @my-event.prevent=${record}></i>`, el, options);
    el.querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    const mine = new Event("my-event", { cancelable: true });
    el.querySelector("i")!.dispatchEvent(mine);
    expect(seen).toEqual([true, true]);
    expect(mine.defaultPrevented).toBe(true);
    // Without the modifier the handler sees an event that is not prevented.
    unrender(el);
    render(html`<a @click=${record}>x</a>`, el, options);
    el.querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(seen).toEqual([true, true, false]);
  });

  it("stops the handlers above a delegated one and the root's own propagation, as stopPropagation() does", () => {
    const el = box();
    const calls: string[] = [];
    const outer: string[] = [];
    window.addEventListener("click", () => outer.push("window"), { once: true });
    render(html`<div @click=${() => calls.push("outer")}><button @click.stop=${() => calls.push("inner")}>x</button></div>`, el, options);
    el.querySelector("button")!.click();
    expect(calls).toEqual(["inner"]);
    // The event never left the document: the window's listener did not run.
    expect(outer).toEqual([]);
    window.dispatchEvent(new Event("click"));
    expect(outer).toEqual(["window"]);
  });

  it("keeps a .stop in the walk from the framework's @document: listeners of that event, whichever was bound first", () => {
    for (const globalFirst of [true, false]) {
      const el = box();
      const calls: string[] = [];
      const global = (e: Event) => calls.push(`document:${e.currentTarget === document}`);
      const button = html`<button @click.stop=${() => calls.push("pick")}>x</button>`;
      const plain = html`<i @click=${() => calls.push("plain")}>y</i>`;
      render(
        globalFirst
          ? html`<div @document:click=${global}>${button}${plain}</div>`
          : html`<div>${button}${plain}</div><p @document:click=${global}></p>`,
        el,
        options,
      );
      el.querySelector("button")!.click();
      expect(calls).toEqual(["pick"]);
      // An event nothing stopped reaches it, after the handlers of the elements.
      el.querySelector("i")!.click();
      expect(calls).toEqual(["pick", "plain", "document:true"]);
      // Pressed on the document itself, there is no walk and it still hears it.
      document.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(calls).toEqual(["pick", "plain", "document:true", "document:true"]);
      unrender(el);
      document.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(calls).toHaveLength(4);
      unrender(el);
      el.remove();
    }
  });

  it("keeps a native document listener's stop from silencing the @document: listeners or the walk, and tells a template's stop from it", () => {
    // `auxclick` is delegated by no other test here, so this native listener is on the document before the framework's.
    const foreign = (e: Event) => e.stopPropagation();
    document.addEventListener("auxclick", foreign);
    const el = box();
    const calls: string[] = [];
    let stopWith = "";
    const press = () => {
      calls.length = 0;
      el.querySelector("button")!.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true }));
      return [...calls];
    };
    render(
      html`<div @auxclick=${() => calls.push("outer")}>
        <button
          @auxclick=${(e: Event) => {
            calls.push("button");
            if (stopWith === "read") calls.push(`read:${typeof e.cancelBubble}`);
            if (stopWith === "method") e.stopPropagation();
            if (stopWith === "immediate") e.stopImmediatePropagation();
            if (stopWith === "bubble") {
              // Writing false is no stop.
              e.cancelBubble = false;
              e.cancelBubble = true;
            }
          }}
        >
          x
        </button>
      </div>
      <p @document:auxclick=${() => calls.push("document")}></p>`,
      el,
      options,
    );
    // Stopped before the walk by a listener outside the framework: the walk and the document's part still run.
    expect(press()).toEqual(["button", "outer", "document"]);
    // The watched cancelBubble still reads as the event's own does.
    stopWith = "read";
    expect(press()).toEqual(["button", "read:boolean", "outer", "document"]);
    // A stop in the walk, written any way, still silences what is above it and the document's parts, a native stop or not.
    // (Setting cancelBubble needs a setter, which happy-dom's events lack.)
    for (stopWith of inBrowser ? ["method", "immediate", "bubble"] : ["method", "immediate"]) expect(press()).toEqual(["button"]);
    stopWith = "";
    // The methods are the event's own again after the walk.
    const event = new MouseEvent("auxclick", { bubbles: true, cancelable: true });
    el.querySelector("button")!.dispatchEvent(event);
    expect(["stopPropagation", "stopImmediatePropagation", "cancelBubble"].filter((name) => Object.hasOwn(event, name))).toEqual([]);
    // An event that keeps its own record of stops (the server DOM's) is called through and put back as it was.
    const seen: string[] = [];
    const record = new MouseEvent("auxclick", { bubbles: true, cancelable: true });
    const stopOwn = function (this: Event) {
      seen.push("own");
      Event.prototype.stopPropagation.call(this);
    };
    let flag = false;
    Object.defineProperty(record, "stopPropagation", { configurable: true, value: stopOwn });
    Object.defineProperty(record, "cancelBubble", { configurable: true, get: () => flag, set: (v: boolean) => (flag = v) });
    stopWith = "method";
    calls.length = 0;
    el.querySelector("button")!.dispatchEvent(record);
    expect(seen).toEqual(["own", "own"]); // the native listener's stop, then the walk's
    expect(calls).toEqual(["button"]);
    expect(Object.getOwnPropertyDescriptor(record, "stopPropagation")!.value).toBe(stopOwn);
    expect(Object.getOwnPropertyDescriptor(record, "cancelBubble")!.get!()).toBe(false);
    stopWith = "";
    document.removeEventListener("auxclick", foreign);
    unrender(el);
    el.remove();
  });

  it("reports a @document: listener that throws and still calls the others, and none drawn by the event itself", () => {
    const el = box();
    const calls: string[] = [];
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => (errors.push(e.error), e.preventDefault());
    window.addEventListener("error", onError);
    let drawn = false;
    const view = () =>
      html`<p @document:click=${() => (
        calls.push("first"),
        (() => {
          throw new Error("broken");
        })()
      )}></p>
        <button @click=${() => {
          drawn = true;
          render(view(), el, options);
        }}>x</button><p @document:click=${() => calls.push("last")}></p>${drawn ? html`<i @document:click=${() => calls.push("late")}></i>` : null}`;
    render(view(), el, options);
    el.querySelector("button")!.click();
    expect(calls).toEqual(["first", "last"]);
    expect(errors.map((e) => (e as Error).message)).toEqual(["broken"]);
    document.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(calls).toContain("late");
    unrender(el);
    window.removeEventListener("error", onError);
  });

  it("still calls the @document: listeners when a handler of the walk throws, reporting the error", () => {
    const el = box();
    const calls: string[] = [];
    const errors: string[] = [];
    const onError = (e: ErrorEvent) => (errors.push((e.error as Error).message), e.preventDefault());
    window.addEventListener("error", onError);
    render(
      html`<button
          @click=${() => {
            throw new Error("walk");
          }}
        >
          x</button
        ><p @document:click=${() => calls.push("outside")}></p>`,
      el,
      options,
    );
    el.querySelector("button")!.click();
    unrender(el);
    window.removeEventListener("error", onError);
    expect(calls).toEqual(["outside"]);
    expect(errors).toEqual(["walk"]);
  });

  it("calls the handlers of one element as its listeners would be: an immediate stop ends them, a throw is reported and they go on", () => {
    const el = box();
    const calls: string[] = [];
    const errors: string[] = [];
    const onError = (e: ErrorEvent) => (errors.push((e.error as Error).message), e.preventDefault());
    window.addEventListener("error", onError);
    let first: (e: Event) => void = () => {};
    const view = () =>
      html`<section @click=${() => calls.push("section")}>
          <button ${spread({ "@click": (e: Event) => first(e) })} @click=${() => calls.push("tag")}>x</button>
        </section>
        <p @document:click=${() => calls.push("document")}></p>`;
    render(view(), el, options);
    const press = () => {
      calls.length = 0;
      el.querySelector("button")!.click();
      return [...calls];
    };
    // A stop that is not immediate keeps the event from the next element, not from the handlers of this one.
    first = (e) => (calls.push("spread"), e.stopPropagation());
    expect(press()).toEqual(["spread", "tag"]);
    // An immediate one is the last of them, and keeps the document's parts too.
    first = (e) => (calls.push("spread"), e.stopImmediatePropagation());
    expect(press()).toEqual(["spread"]);
    // One that throws is reported, and the rest still hear the event, those of the elements above too.
    first = () => {
      throw new Error("spread");
    };
    expect(press()).toEqual(["tag", "section", "document"]);
    window.removeEventListener("error", onError);
    unrender(el);
    expect(errors).toEqual(["spread"]);
  });

  it("gives an event that does not bubble the same rules among the handlers of its target", () => {
    const el = box();
    const calls: string[] = [];
    let first: (e: Event) => void = () => {};
    render(html`<input ${spread({ "@input": (e: Event) => first(e) })} @input=${() => calls.push("tag")} />`, el, options);
    const press = () => {
      calls.length = 0;
      el.querySelector("input")!.dispatchEvent(new Event("input"));
      return [...calls];
    };
    first = (e) => (calls.push("spread"), e.stopPropagation());
    expect(press()).toEqual(["spread", "tag"]);
    first = (e) => (calls.push("spread"), e.stopImmediatePropagation());
    expect(press()).toEqual(["spread"]);
    unrender(el);
  });

  it("draws what the walk changed before the @document: listeners, so a part it removed does not run", () => {
    const calls: string[] = [];
    const { el } = shown({ open: true, tag: "a" }, (s) => {
      const tag = s.tag;
      return html`<button @click=${() => ((s.open = false), (s.tag = "b"))}>x</button
        >${s.open ? html`<p @document:click=${() => calls.push(`outside:${tag}`)}></p>` : null}<i @document:click=${() => calls.push(`always:${tag}`)}></i>`;
    });
    el.querySelector("button")!.click();
    // The menu closed in the walk and its listener went with it; the other one sees the state the walk left.
    expect(calls).toEqual(["always:b"]);
    document.body.click();
    expect(calls).toEqual(["always:b", "always:b"]);
  });

  it("stops the native listeners above a direct one", () => {
    const el = box();
    const calls: string[] = [];
    el.addEventListener("my-event", () => calls.push("native"));
    render(html`<i @my-event.stop=${() => calls.push("handler")}></i>`, el, options);
    // The wrapper div is the box; the part sits on the <i>.
    el.querySelector("i")!.dispatchEvent(new Event("my-event", { bubbles: true }));
    expect(calls).toEqual(["handler"]);
  });

  it("takes the modifiers in any order, and runs both", () => {
    const el = box();
    const seen: string[] = [];
    render(html`<a @click.stop.prevent=${(e: Event) => seen.push(`${e.defaultPrevented}`)}>x</a>`, el, options);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    el.querySelector("a")!.dispatchEvent(click);
    expect(seen).toEqual(["true"]);
    expect(click.defaultPrevented).toBe(true);
  });

  it("calls an object handler through the modifiers, and nothing for a null one", () => {
    const el = box();
    const seen: string[] = [];
    render(html`<a @click.prevent=${{ handleEvent: (e: Event) => seen.push(e.type) }}>x</a><b @click.stop=${null}>y</b>`, el, options);
    el.querySelector("a")!.click();
    el.querySelector("b")!.click();
    expect(seen).toEqual(["click"]);
  });

  it("takes a spread's listener with modifiers, as a listener written on the tag", () => {
    const el = box();
    const calls: string[] = [];
    let on = true;
    const view = () =>
      html`<div ${spread({
        "@click.self": () => calls.push("self"),
        "@click.stop.prevent": (e: Event) => calls.push(`stop:${e.defaultPrevented}`),
        "@pointerdown.capture": (e: Event) => calls.push(`capture:${e.eventPhase}`),
        "@wheel.passive": { handleEvent: () => calls.push("passive") },
        "@my.event": () => calls.push("dotted"),
        ...(on ? { "@keydown.stop": () => calls.push("keydown") } : {}),
      })}><b>x</b></div>`;
    render(view(), el, options);
    const div = el.querySelector("div")!;
    const outer: string[] = [];
    // The stop is the delegated walk's, at the document: a native listener on an ancestor has run, one above the document has not.
    const onWindow = () => outer.push("window");
    window.addEventListener("click", onWindow);
    // A click on the child: .self skips its listener, .stop.prevent runs, and the stop keeps it from the parent.
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    div.querySelector("b")!.dispatchEvent(click);
    expect(calls).toEqual(["stop:true"]);
    expect(click.defaultPrevented).toBe(true);
    expect(outer).toEqual([]);
    window.removeEventListener("click", onWindow);
    // On the element itself .self runs too.
    div.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(calls).toEqual(["stop:true", "self", "stop:true"]);
    calls.length = 0;
    // Capture is the listener's own option: it runs while capturing, before a listener on the child.
    div.querySelector("b")!.addEventListener("pointerdown", () => calls.push("child"));
    div.querySelector("b")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(calls).toEqual(["capture:1", "child"]);
    div.dispatchEvent(new Event("wheel"));
    div.dispatchEvent(new Event("my.event"));
    div.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
    expect(calls).toEqual(["capture:1", "child", "passive", "dotted", "keydown"]);
    // A record without a key takes its listener off, with the options it was added with.
    calls.length = 0;
    on = false;
    render(view(), el, options);
    div.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
    div.querySelector("b")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(calls).toEqual(["capture:1", "child"]);
    // Taking the part off the page takes the capturing listener off with it.
    unrender(el);
    calls.length = 0;
    div.querySelector("b")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(calls).toEqual(["child"]);
  });

  it("runs a spread's listener among the handlers of the elements, in the order the same listener on the tag does", () => {
    /** What a click on the button calls, for a spread of `record` on the div and for the tag written with `attr`. */
    const clicks = (spreadView: (calls: string[]) => Template, tagView: (calls: string[]) => Template) =>
      [spreadView, tagView].map((view) => {
        const el = box();
        const calls: string[] = [];
        render(view(calls), el, options);
        el.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        unrender(el);
        el.remove();
        return calls;
      });
    // A stop on an ancestor does not keep the descendants' delegated handlers from running.
    const [stopSpread, stopTag] = clicks(
      (c) => html`<div ${spread({ "@click.stop": () => c.push("div") })}><button @click=${() => c.push("button")}>x</button></div>`,
      (c) => html`<div @click.stop=${() => c.push("div")}><button @click=${() => c.push("button")}>x</button></div>`,
    );
    expect(stopTag).toEqual(["button", "div"]);
    expect(stopSpread).toEqual(stopTag);
    // Beside a binding of the same event on the element, both run.
    const [besideSpread, besideTag] = clicks(
      (c) => html`<div ${spread({ "@click.stop": () => c.push("a") })} @click=${() => c.push("b")}><button>x</button></div>`,
      (c) => html`<div @click.stop=${() => c.push("a")} @click=${() => c.push("b")}><button>x</button></div>`,
    );
    expect(besideTag).toEqual(["a", "b"]);
    expect(besideSpread).toEqual(besideTag);
    // A prevent on an ancestor comes after the handlers below it, which see the default as it was.
    const [preventSpread, preventTag] = clicks(
      (c) =>
        html`<div ${spread({ "@click.prevent": () => c.push("div") })}><button @click=${(e: Event) => c.push(`button:${e.defaultPrevented}`)}>x</button></div>`,
      (c) =>
        html`<div @click.prevent=${() => c.push("div")}><button @click=${(e: Event) => c.push(`button:${e.defaultPrevented}`)}>x</button></div>`,
    );
    expect(preventTag).toEqual(["button:false", "div"]);
    expect(preventSpread).toEqual(preventTag);
    // What a handler changes is drawn after the walk, not in the middle of it: a menu closed by an item's handler still hears
    // the click on its own handler, whichever way the item's handler was written.
    const [closeSpread, closeTag] = [true, false].map((viaSpread) => {
      const calls: string[] = [];
      const { el } = shown({ open: true }, (s) => {
        const close = () => {
          calls.push("item");
          s.open = false;
        };
        const item = viaSpread ? html`<button ${spread({ "@click": close })}>x</button>` : html`<button @click=${close}>x</button>`;
        return html`<section @click=${() => calls.push("section")}>${s.open ? html`<div @click=${() => calls.push("menu")}>${item}</div>` : null}</section>`;
      });
      el.querySelector("button")!.click();
      return calls;
    });
    expect(closeTag).toEqual(["item", "menu", "section"]);
    expect(closeSpread).toEqual(closeTag);
    // A key taken off the record while the event is on its way does not run, as a listener taken off does not.
    const gone = box();
    const ran: string[] = [];
    let both = true;
    const pair = () =>
      html`<p ${spread({
        "@click": () => {
          ran.push("first");
          both = false;
          render(pair(), gone, options);
        },
        ...(both ? { "@click.self": () => ran.push("second") } : {}),
      })}>x</p>`;
    render(pair(), gone, options);
    gone.querySelector("p")!.click();
    expect(ran).toEqual(["first"]);
    // Taking the key off the record takes the handler off the element.
    const el = box();
    const calls: string[] = [];
    let on = true;
    const view = () => html`<div ${spread(on ? { "@click.stop": () => calls.push("div") } : {})}><button>x</button></div>`;
    render(view(), el, options);
    el.querySelector("button")!.click();
    on = false;
    render(view(), el, options);
    el.querySelector("button")!.click();
    expect(calls).toEqual(["div"]);
  });

  it("refuses a spread's unknown modifier, as a tag's, and keeps listeners of one type with other modifiers apart", () => {
    const el = box();
    expect(() => render(html`<a ${spread({ "@click.stop.enter": () => {} })}>x</a>`, el, options)).toThrow(
      /"\.enter" is no listener modifier/,
    );
    expect(() => render(html`<a ${spread({ "@document:click.stop": () => {} })}>x</a>`, el, options)).toThrow(
      /bind a listener of the document on the tag/,
    );
    expect(() => render(html`<a ${spread({ "@window:resize.passive": () => {} })}>x</a>`, el, options)).toThrow(/of the window on the tag/);
    const calls: string[] = [];
    let record: Record<string, () => void> = { "@click": () => calls.push("plain"), "@click.capture": () => calls.push("capture") };
    const view = () => html`<a ${spread(record)}>x</a>`;
    render(view(), el, options);
    el.querySelector("a")!.click();
    expect(calls).toEqual(["capture", "plain"]);
    record = { "@click": () => calls.push("plain2") };
    render(view(), el, options);
    calls.length = 0;
    el.querySelector("a")!.click();
    expect(calls).toEqual(["plain2"]);
  });

  it("refuses a listener with no event name", () => {
    expect(() => splitModifiers("@.prevent")).toThrow(/needs an event name/);
    expect(() => splitModifiers("@document:.stop")).toThrow(/needs an event name/);
    expect(() => scan(["<a @.prevent=", "></a>"])).toThrow(/needs an event name/);
    expect(() => splitModifiers("$prevent", "$")).toThrow(/needs an event name/);
  });

  it("does nothing once a handler becomes null, modifiers included", () => {
    const el = box();
    let on = true;
    const view = () => html`<a @click.prevent.stop=${on ? () => {} : null}>x</a><i @document:keydown.prevent=${on ? () => {} : null}></i>`;
    render(view(), el, options);
    on = false;
    render(view(), el, options);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    el.querySelector("a")!.dispatchEvent(click);
    const key = new KeyboardEvent("keydown", { bubbles: true, cancelable: true });
    document.dispatchEvent(key);
    expect([click.defaultPrevented, key.defaultPrevented]).toEqual([false, false]);
  });

  it("skips the handler for an event of a descendant with .self, and still prevents nothing", () => {
    const el = box();
    const calls: string[] = [];
    render(
      html`<div class="p" @click.self.prevent=${(e: Event) => calls.push(`self:${e.defaultPrevented}`)}><button>x</button></div>
        <section @scroll.self=${() => calls.push("scroll")}><button>y</button></section>`,
      el,
      options,
    );
    const child = new MouseEvent("click", { bubbles: true, cancelable: true });
    el.querySelector("button")!.dispatchEvent(child);
    expect(calls).toEqual([]);
    expect(child.defaultPrevented).toBe(false);
    const own = new MouseEvent("click", { bubbles: true, cancelable: true });
    el.querySelector(".p")!.dispatchEvent(own);
    expect(calls).toEqual(["self:true"]);
    // A direct listener too.
    el.querySelectorAll("button")[1].dispatchEvent(new Event("scroll", { bubbles: true }));
    expect(calls).toEqual(["self:true"]);
    el.querySelector("section")!.dispatchEvent(new Event("scroll"));
    expect(calls).toEqual(["self:true", "scroll"]);
  });

  it("works in a shadow root's delegation too", () => {
    const host = box();
    const root = host.attachShadow({ mode: "open" });
    const calls: string[] = [];
    render(
      html`<div @click.self=${() => calls.push("div")}><button @click.stop=${() => calls.push("button")}>x</button></div>`,
      root as unknown as Element,
      {
        host: null,
        delegate: root,
      },
    );
    root.querySelector("button")!.click();
    expect(calls).toEqual(["button"]);
  });
});

describe(".capture and .passive (TPL-27)", () => {
  it("listens in the capture phase: before a descendant's own listener, and a part with it is not delegated", () => {
    const el = box();
    const calls: string[] = [];
    render(
      html`<div @click.capture=${() => calls.push("capture")} @pointerdown=${() => calls.push("delegated")}><button>x</button></div>`,
      el,
      options,
    );
    const button = el.querySelector("button")!;
    button.addEventListener("click", () => calls.push("target"));
    button.click();
    expect(calls).toEqual(["capture", "target"]);
    // It is its own listener: a delegated type with the modifier is not in the root's table of handlers.
    button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(calls).toEqual(["capture", "target", "delegated"]);
  });

  it("hears an event a descendant stops, and one that does not bubble", () => {
    const el = box();
    const calls: string[] = [];
    render(
      html`<div @click.capture=${() => calls.push("capture")} @scroll.capture=${() => calls.push("scroll")}><button>x</button></div>`,
      el,
      options,
    );
    const button = el.querySelector("button")!;
    button.addEventListener("click", (e) => e.stopPropagation());
    button.click();
    // `scroll` does not bubble: only the capture phase of an ancestor sees it.
    button.dispatchEvent(new Event("scroll"));
    expect(calls).toEqual(["capture", "scroll"]);
  });

  it("applies .stop and .prevent to a capturing listener, stopping the event before it reaches the target", () => {
    const el = box();
    const calls: string[] = [];
    render(
      html`<div @click.capture.stop.prevent=${(e: Event) => calls.push(`capture:${e.defaultPrevented}`)}><button>x</button></div>`,
      el,
      options,
    );
    const button = el.querySelector("button")!;
    button.addEventListener("click", () => calls.push("target"));
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    button.dispatchEvent(click);
    expect(calls).toEqual(["capture:true"]);
    expect(click.defaultPrevented).toBe(true);
  });

  it("adds a passive listener, whose handler cannot prevent the default", () => {
    const el = box();
    const calls: string[] = [];
    render(
      html`<div @wheel.passive=${(e: Event) => (e.preventDefault(), calls.push("passive"))}></div>
        <p @wheel=${(e: Event) => (e.preventDefault(), calls.push("active"))}></p>`,
      el,
      options,
    );
    const passive = new WheelEvent("wheel", { bubbles: true, cancelable: true });
    el.querySelector("div")!.dispatchEvent(passive);
    const active = new WheelEvent("wheel", { bubbles: true, cancelable: true });
    el.querySelector("p")!.dispatchEvent(active);
    expect(calls).toEqual(["passive", "active"]);
    if (inBrowser) expect([passive.defaultPrevented, active.defaultPrevented]).toEqual([false, true]);
  });

  it("lets .prevent prevent where the browser's listener is passive by default (wheel on the window)", () => {
    const el = box();
    render(html`<i @window:wheel.prevent=${() => {}}></i>`, el, options);
    const prevented = new WheelEvent("wheel", { bubbles: true, cancelable: true });
    window.dispatchEvent(prevented);
    unrender(el);
    // Without it the window's listener is passive, and a handler that prevents is ignored.
    render(html`<b @window:wheel=${(e: Event) => e.preventDefault()}></b>`, el, options);
    const ignored = new WheelEvent("wheel", { bubbles: true, cancelable: true });
    window.dispatchEvent(ignored);
    if (inBrowser) expect([prevented.defaultPrevented, ignored.defaultPrevented]).toEqual([true, false]);
  });

  it("passes passive to a delegated type, which then has its own listener", () => {
    const el = box();
    const calls: string[] = [];
    render(html`<button @click.passive=${() => calls.push("click")}>x</button>`, el, options);
    el.querySelector("button")!.click();
    expect(calls).toEqual(["click"]);
  });

  it("listens on the document or window in the capture phase while drawn, and takes the listener off", () => {
    const el = box();
    const calls: string[] = [];
    let on = true;
    const view = () =>
      html`<p>${on ? html`<i @document:pointerdown.capture=${(e: Event) => calls.push(`doc:${e.eventPhase}`)} @window:resize.passive=${() => calls.push("win")}></i>` : null}</p>`;
    render(view(), el, options);
    const stopper = document.createElement("button");
    el.append(stopper);
    stopper.addEventListener("pointerdown", (e) => e.stopPropagation());
    stopper.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    window.dispatchEvent(new Event("resize"));
    // The document saw it in the capture phase (1), though the button stopped it at the target.
    expect(calls).toEqual(["doc:1", "win"]);
    on = false;
    render(view(), el, options);
    stopper.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    window.dispatchEvent(new Event("resize"));
    expect(calls).toEqual(["doc:1", "win"]);
  });
});
