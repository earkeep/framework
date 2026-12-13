import { describe, it, expect, afterEach } from "vitest";
import { serverState, STATE_ID } from "../../../src/server_render.ts";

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
