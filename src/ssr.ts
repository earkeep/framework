/** Server-side rendering support: where code runs, state handover and the pending-task protocol. */

import { SERVER_RENDER } from "./flags.ts";

export const STATE_ID = "earkeep-state";

/** True while the page is being rendered on the server. The renderer marks the document before scripts run. */
export function isServerRender(): boolean {
  return SERVER_RENDER && typeof document !== "undefined" && document.documentElement?.getAttribute("data-earkeep-render") === "server";
}

const parsed = new WeakMap<Element, { text: string; state: Record<string, unknown> }>();

/** State written by the server render, keyed by token. */
export function serverState(): Record<string, unknown> | null {
  if (!SERVER_RENDER || typeof document === "undefined" || isServerRender()) return null;
  const script = document.getElementById(STATE_ID);
  if (!script) return null;
  // An element's textContent is a string, never null.
  const text = script.textContent!;
  const cached = parsed.get(script);
  if (cached && cached.text === text) return cached.state;
  try {
    const state = JSON.parse(text || "{}");
    parsed.set(script, { text, state });
    return state;
  } catch {
    return null;
  }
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
