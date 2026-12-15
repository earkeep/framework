/**
 * The elements of the doc's examples, defined one by one: the runtime entry of a test page loads the module of a tag only
 * when a wake asks for it. What they do is logged on the window they run in, which is the page's, so a test sees it.
 */
import { UIElement } from "../../../src/element.ts";
import { html, repeat } from "../../../src/template.ts";
import { reactive } from "../../../src/reactivity.ts";

type Page = typeof globalThis & { __log: string[]; __state: typeof state };

const state = reactive({ files: ["notes.md", "todo.md"] });
(globalThis as Page).__state = state;
const log = (what: string) => ((globalThis as Page).__log ??= []).push(what);

const elements: Record<string, () => CustomElementConstructor> = {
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
