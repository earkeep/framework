/**
 * The elements of the doc's examples, defined one by one: the runtime entry of a test page loads the module of a tag only
 * when a wake asks for it. What they do is logged on the window they run in, which is the page's, so a test sees it.
 */
import { UIElement } from "../../../src/element.ts";
import { html, repeat, type Template } from "../../../src/template.ts";
import { reactive } from "../../../src/reactivity.ts";

type Page = typeof globalThis & { __log: string[]; __state: typeof state };

const state = reactive({ files: ["notes.md", "todo.md"], deaf: false, done: false });
(globalThis as Page).__state = state;
const log = (what: string) => ((globalThis as Page).__log ??= []).push(what);
/** Logs what a listener of the document got, and keeps the event itself for the test to compare. */
const seen = (what: string, e: Event, inside: boolean) => {
  ((globalThis as Page & { __seen?: Event[] }).__seen ??= []).push(e);
  log(`${what} ${e.type} ${e.currentTarget === document} ${(e.target as Element).localName} phase=${e.eventPhase} inside=${inside}`);
};

const elements: Record<string, () => CustomElementConstructor> = {
  // Defined, and never takes over its drawing: what a host is when its view model never loads.
  "ek-inert": () => class extends HTMLElement {},
  // Fails in its setup, as an element does that has a bug.
  "ek-broken": () =>
    class extends UIElement {
      render(): Template {
        throw new Error("a bug");
      }
    },
  "ek-check": () =>
    class extends UIElement {
      render() {
        return html`<input type="checkbox" @click=${(e: Event) => log(`checked ${(e.target as HTMLInputElement).checked}`)} />`;
      }
    },
  "ek-skip": () =>
    class extends UIElement {
      render() {
        return html`<p>drawn in the browser</p>`;
      }
    },

  // Modifiers on three listeners of one click: the replay runs them as a client render does.
  "ek-stop": () =>
    class extends UIElement {
      render() {
        return html`<section @click.self=${() => log("self")}><div @click.capture=${() => log("capture")}><button @click=${() => log("button")}>Go</button></div></section>`;
      }
    },

  // Events beyond the ten the bootstrap always hears: the build lists them, so the host sleeps through them.
  "ek-events": () =>
    class extends UIElement {
      render() {
        return html`<p @dblclick=${() => log("dbl")} @pick=${() => log("pick")}>x</p>`;
      }
    },

  "ek-shadow-change": () =>
    class extends UIElement {
      static shadow = true;
      render() {
        return html`<input @change=${() => log("change")} />`;
      }
    },
  "ek-stop-out": () =>
    class extends UIElement {
      render() {
        return html`<section @click=${() => log("outer")}><button @click.stop=${() => log("stop")}>Go</button></section>`;
      }
    },
  "ek-self": () =>
    class extends UIElement {
      render() {
        return html`<div @click.prevent.self=${() => log("self")}><a href="#x">x</a></div>`;
      }
    },
  "ek-img": () =>
    class extends UIElement {
      render() {
        return html`<img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" @load=${() => log("load")} />`;
      }
    },
  "ek-wheel": () =>
    class extends UIElement {
      render() {
        return html`<p @wheel.prevent=${() => log("wheel")}>x</p>`;
      }
    },

  "ek-self-host": () =>
    class extends UIElement {
      render() {
        return html`<ek-shadow-change @click.stop.self=${() => log("host")}></ek-shadow-change>`;
      }
    },

  "ek-self-slot": () =>
    class extends UIElement {
      render() {
        return html`<ek-shadow-change @click.prevent.self=${() => log("slot-self")}></ek-shadow-change>`;
      }
    },

  "ek-slot-self": () =>
    class extends UIElement {
      static shadow = true;
      render() {
        return html`<slot @click.prevent.self=${() => log("slot")}></slot>`;
      }
    },

  "ek-rows": () =>
    class extends UIElement {
      render() {
        return html`<table>${repeat(
          state.files,
          (f) => f,
          (f) => html`<tr><td @click=${() => log("row " + f)}>${f}</td></tr>`,
        )}</table>`;
      }
    },

  "ek-closed": () =>
    class extends UIElement {
      static shadow: ShadowRootInit = { mode: "closed" };
      render() {
        return html`<h3 @click=${() => log("closed")}>${state.files[0]}</h3><ek-hello></ek-hello><div><section></section></div>`;
      }
    },

  // A click-outside menu: its handler gets the event as the document dispatched it.
  "ek-dropdown": () =>
    class extends UIElement {
      render() {
        return html`<div><button @document:click=${(e: Event) => seen("outside", e, e.composedPath().includes(this))}>Menu</button></div>`;
      }
    },
  // Every kind of listener of one click: client order is the window's capture, the document's, the button's, the document's, the window's.
  "ek-both": () =>
    class extends UIElement {
      render() {
        return html`<section @window:click.capture=${() => log("window capture")} @document:click.capture=${() => log("document capture")} @document:click=${() => log("document")} @window:click=${() => log("window")}><button @click=${() => log("button")}>Go</button></section>`;
      }
    },
  "ek-shortcut": () =>
    class extends UIElement {
      render() {
        return html`<p @window:keydown.prevent=${(e: KeyboardEvent) => log(`key ${e.key} ${e.currentTarget === window}`)}>x</p>`;
      }
    },
  "ek-second": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click=${() => log("second click")} @document:keyup=${() => log("second keyup")}>second</p>`;
      }
    },
  // A listener that throws, and one that stops the event in the capture phase, where the elements and the window never hear it.
  "ek-fails": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click=${() => {
          throw new Error("boom");
        }}>x</p>`;
      }
    },
  "ek-stopper": () =>
    class extends UIElement {
      render() {
        return html`<section @document:click.capture=${(e: Event) => {
          e.stopPropagation();
          log("capture stop");
        }} @window:click=${() => log("window click")} @document:keyup=${(e: Event) => {
          e.stopPropagation();
          log("document stop");
        }} @window:keyup=${() => log("window keyup")}><button @click=${() => log("button")}>Go</button></section>`;
      }
    },
  // A scroll of the document reaches the window too: a listener on either hears it, and one dispatched at the window alone reaches only the window's.
  "ek-scroll-doc": () =>
    class extends UIElement {
      render() {
        return html`<p @document:scroll=${() => log("doc scroll")}>x</p>`;
      }
    },
  "ek-scroll-win": () =>
    class extends UIElement {
      render() {
        return html`<p @window:scroll=${() => log("win scroll")}>x</p>`;
      }
    },
  // A handler that stops the event itself, as code can: the bootstrap knows nothing of it.
  "ek-menu": () =>
    class extends UIElement {
      render() {
        return html`<div @click=${(e: Event) => {
          e.stopPropagation();
          log("inside");
        }} @document:click=${() => log("close")}>Menu</div>`;
      }
    },
  "ek-resizer": () =>
    class extends UIElement {
      render() {
        return html`<p @window:resize=${(e: Event) => log(`resize ${(e as Event & { n?: number }).n} ${e.currentTarget === window} ${e.target === window}`)}>x</p>`;
      }
    },

  // Listeners that are not the bubble phase of a bubbling event: a capture listener, a prevent in the bubble phase, a pair for the order of events.
  "ek-capdoc": () =>
    class extends UIElement {
      render() {
        return html`<p @document:scroll.capture=${() => log("cap scroll")}>x</p>`;
      }
    },
  "ek-capclick": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click.capture.prevent=${() => log("cap click")}>x</p>`;
      }
    },
  "ek-preventclick": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click.prevent=${() => log("prevent click")}>x</p>`;
      }
    },
  "ek-preventself": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click.prevent.self=${() => log("prevent self")}>x</p>`;
      }
    },
  "ek-ord-a": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click=${(e: Event) => log(`a${(e as Event & { n?: number }).n}`)}>a</p>`;
      }
    },
  "ek-ord-b": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click=${(e: Event) => log(`b${(e as Event & { n?: number }).n}`)}>b</p>`;
      }
    },
  // A host inside a host, both with a listener of the document: a client render attaches the outer one first.
  "ek-nest-out": () =>
    class extends UIElement {
      render() {
        return html`<div @document:click=${() => log("outer")}><ek-nest-in></ek-nest-in></div>`;
      }
    },
  "ek-nest-shadow": () =>
    class extends UIElement {
      static shadow = true;
      render() {
        return html`<div @document:click=${() => log("outer")}><ek-nest-in></ek-nest-in></div>`;
      }
    },
  "ek-nest-in": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click=${() => log("inner")}>x</p>`;
      }
    },
  // An awake ancestor that stops the click, around a host that sleeps.
  "ek-wrap": () =>
    class extends UIElement {
      render() {
        return html`<div @click.stop=${() => log("wrap")}><ek-leaf></ek-leaf></div>`;
      }
    },
  "ek-leaf": () =>
    class extends UIElement {
      render() {
        return html`<button @click=${state.deaf ? null : () => log("leaf")}>Leaf</button>`;
      }
    },
  "ek-stopleaf": () =>
    class extends UIElement {
      render() {
        return html`<div @click=${() => log("leafdiv")}><button @click=${(e: Event) => {
          e.stopPropagation();
          log("leaf");
        }}>Leaf</button></div>`;
      }
    },
  "ek-plainwrap": () =>
    class extends UIElement {
      render() {
        return html`<div @click=${() => log("plain")}><ek-stopleaf></ek-stopleaf></div>`;
      }
    },
  // The leaf's handler is null once it has run, as a handler is that a template drops (`done ? null : …`).
  "ek-onceleaf": () =>
    class extends UIElement {
      render() {
        return html`<button @click.stop=${
          state.done
            ? null
            : () => {
                state.done = true;
                log("leaf");
              }
        }>Leaf</button>`;
      }
    },
  "ek-oncewrap": () =>
    class extends UIElement {
      render() {
        return html`<div @click=${() => log("plain")}><ek-onceleaf></ek-onceleaf></div>`;
      }
    },
  "ek-slowkey": () =>
    class extends UIElement {
      render() {
        return html`<p @document:keydown=${() => log("slow key")}>s</p>`;
      }
    },
  // A listener whose handler dispatches another event at the document, and a host that hears it among others.
  "ek-nester": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click=${() => {
          log("n click");
          document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
        }}>n</p>`;
      }
    },
  "ek-qhost": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click=${() => log("q click")} @document:keyup=${() => log("q keyup")} @document:keydown=${() => log("q keydown")}>q</p>`;
      }
    },
  "ek-wrap-shadow": () =>
    class extends UIElement {
      static shadow = true;
      render() {
        return html`<div @click.stop=${() => log("wrap")}><ek-leaf></ek-leaf></div>`;
      }
    },
  // A handler that dispatches the very event it was given at another node.
  "ek-redispatch": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click=${(e: Event) => {
          document.getElementById("t")!.dispatchEvent(e);
        }}>x</p>`;
      }
    },
  // A key trap: stops the event, and every other listener of it, in the window's capture phase.
  "ek-trap": () =>
    class extends UIElement {
      render() {
        return html`<p @window:keyup.capture=${(e: Event) => {
          e.stopImmediatePropagation();
          log("trap");
        }}>x</p>`;
      }
    },
  "ek-stopdoc": () =>
    class extends UIElement {
      render() {
        return html`<p @document:click=${(e: Event) => {
          e.stopPropagation();
          log("stopdoc");
        }}>x</p>`;
      }
    },
  "ek-imm": () =>
    class extends UIElement {
      render() {
        return html`<p @document:keyup=${(e: Event) => {
          e.stopImmediatePropagation();
          log("imm");
        }}>x</p>`;
      }
    },
  "ek-two": () =>
    class extends UIElement {
      render() {
        return html`<p @document:keydown=${() => log("doc key")} @window:keydown.prevent=${() => log("win key")}>x</p>`;
      }
    },

  "ek-hello": () =>
    class extends UIElement {
      render() {
        return html`<p>${"Ada"}</p>`;
      }
    },
  "ek-pin": () =>
    class extends UIElement {
      render() {
        return html`<form @submit.prevent=${() => log("save")}><button @click=${() => log("pin")}>Pin</button></form>`;
      }
    },
  "ek-files-list": () =>
    class extends UIElement {
      render() {
        return html`<ul>${repeat(
          state.files,
          (f) => f,
          (f) => html`<li>${f}</li>`,
        )}</ul>`;
      }
    },
};

/** Defines `tag`; the tags of one test page are loaded one at a time, as a build's lazy modules are. */
export function define(tag: string): void {
  (globalThis as Page & { __loaded?: string[] }).__loaded ??= [];
  (globalThis as Page & { __loaded: string[] }).__loaded.push(tag);
  customElements.define(tag, elements[tag]());
}
