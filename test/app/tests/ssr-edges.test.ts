import { describe, it, expect, afterEach } from "vitest";
import { installRenderHooks, type PageOutcome } from "../../../src/server/page.ts";
import { serverState, STATE_ID } from "../../../src/ssr.ts";

afterEach(() => document.getElementById(STATE_ID)?.remove());

describe("state from the server render", () => {
  it("is null when the state script is not valid JSON", () => {
    const script = document.createElement("script");
    script.type = "application/json";
    script.id = STATE_ID;
    script.textContent = "{not json";
    document.body.append(script);
    expect(serverState()).toBeNull();
  });
});

describe("the render hooks", () => {
  it("wait for the page to load before finishing", async () => {
    const own = Object.getOwnPropertyDescriptor(document, "readyState");
    let state = "loading";
    Object.defineProperty(document, "readyState", { get: () => state, configurable: true });
    try {
      installRenderHooks(2000);
      const outcome = (window as unknown as { __earkeepRender: Promise<PageOutcome> }).__earkeepRender;
      let done = false;
      void outcome.then(() => (done = true));
      await new Promise((r) => setTimeout(r, 20));
      expect(done).toBe(false);
      state = "complete";
      dispatchEvent(new Event("load"));
      expect((await outcome).ok).toBe(true);
    } finally {
      if (own) Object.defineProperty(document, "readyState", own);
      else delete (document as unknown as Record<string, unknown>).readyState;
    }
  });
});
