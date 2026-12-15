import { describe, it, expect, afterEach } from "vitest";
import { serverState, STATE_ID } from "../../../src/server_render.ts";

afterEach(() => document.querySelectorAll(`script[id^="${STATE_ID}"]`).forEach((s) => s.remove()));

describe("state from the server render", () => {
  it("is null when the state script is not valid JSON", () => {
    const script = document.createElement("script");
    script.type = "application/json";
    script.id = STATE_ID;
    script.textContent = "{not json";
    document.body.append(script);
    expect(serverState()).toBeNull();
  });

  it("is the state of every chunk the page streamed in, and what a chunk that has not arrived whole does not hold", () => {
    const add = (id: string, text: string) => {
      const script = document.createElement("script");
      script.type = "application/json";
      script.id = id;
      script.textContent = text;
      document.body.append(script);
      return script;
    };
    add(STATE_ID, '{"/::A":{"n":1}}');
    const second = add(`${STATE_ID}-2`, '{"/b::B":{"n":2');
    add(`${STATE_ID}-x`, '{"/c::C":{"n":3}}');
    // The second chunk ends inside its script: what is there is not state yet.
    expect(serverState()).toEqual({ "/::A": { n: 1 } });
    second.textContent = '{"/b::B":{"n":2}}';
    expect(serverState()).toEqual({ "/::A": { n: 1 }, "/b::B": { n: 2 } });
    expect(serverState()).toEqual({ "/::A": { n: 1 }, "/b::B": { n: 2 } });
  });
});
