/** Server-side rendering support: where code runs, state handover and the pending-task protocol. */

import { SERVER_RENDER } from "./flags.ts";

export const STATE_ID = "earkeep-state";

/** True while the page is being rendered on the server. The renderer marks the document before scripts run. */
export function isServerRender(): boolean {
  return SERVER_RENDER && typeof document !== "undefined" && document.documentElement?.getAttribute("data-earkeep-render") === "server";
}

const parsed = new WeakMap<Element, { text: string; state: Record<string, unknown> | null }>();

/** The state one script holds, or null when it is not JSON. */
function stateOf(script: Element): Record<string, unknown> | null {
  // An element's textContent is a string, never null.
  const text = script.textContent!;
  const cached = parsed.get(script);
  if (cached && cached.text === text) return cached.state;
  let state: Record<string, unknown> | null = null;
  try {
    state = JSON.parse(text || "{}");
  } catch {
    // Not JSON (yet): a page being streamed may end a chunk inside it.
  }
  parsed.set(script, { text, state });
  return state;
}

/** State written by the server render, keyed by token: the page's state script, and the ones of the chunks it streamed in
 * (`earkeep-state-2`, ...), which hold the state of the hosts of those chunks (SSR-32). */
export function serverState(): Record<string, unknown> | null {
  if (!SERVER_RENDER || typeof document === "undefined" || isServerRender()) return null;
  const scripts = [...document.querySelectorAll(`script[id^="${STATE_ID}"]`)].filter((script) =>
    new RegExp(`^${STATE_ID}(-[0-9]+)?$`).test(script.id),
  );
  const states = scripts.map(stateOf).filter((state) => state !== null);
  return states.length ? Object.assign({}, ...states) : null;
}

/** Write the state of every live Snapshot model into the page. */
export function writeState(state: Record<string, unknown>) {
  let script = document.getElementById(STATE_ID);
  if (!script) {
    script = document.createElement("script");
    script.setAttribute("type", "application/json");
    script.id = STATE_ID;
    document.body.append(script);
  }
  script.textContent = JSON.stringify(state).replace(/</g, "\\u003c");
}

/** The community pending-task protocol event. */
export class PendingTaskEvent extends Event {
  constructor(readonly complete: Promise<void>) {
    super("pending-task", { bubbles: true, composed: true });
  }
}
