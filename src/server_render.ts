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

/** The state script with the id of the `n`th chunk of state: `earkeep-state`, `earkeep-state-2`, and so on. */
const scriptOf = (n: number) => document.getElementById(n === 1 ? STATE_ID : `${STATE_ID}-${n}`);

/** State written by the server render, keyed by token: the page's state script, and the ones of the chunks it streamed in
 * (`earkeep-state-2`, ... one after the other, SSR-32), which hold the state of the hosts of those chunks. */
export function serverState(): Record<string, unknown> | null {
  if (!SERVER_RENDER || typeof document === "undefined" || isServerRender()) return null;
  const first = scriptOf(1);
  if (!first) return null;
  // The usual page has one script: its state is read as it always was, with no look at the others.
  const second = scriptOf(2);
  if (!second) return stateOf(first);
  const states = [first, second];
  for (let n = 3, next = scriptOf(n); next; next = scriptOf(++n)) states.push(next);
  const parsed = states.map(stateOf).filter((state) => state !== null);
  return parsed.length ? Object.assign({}, ...parsed) : null;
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
