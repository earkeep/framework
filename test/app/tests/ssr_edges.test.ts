import { describe, it, expect, afterEach, vi } from "vitest";
import { serverState, STATE_ID } from "../../../src/server_render.ts";

afterEach(() => document.querySelectorAll(`script[id^="${STATE_ID}"]`).forEach((s) => s.remove()));

describe("state from the server render (SSR-32)", () => {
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

  it("reads the usual page's one script without looking at the page for others", () => {
    const script = document.createElement("script");
    script.type = "application/json";
    script.id = STATE_ID;
    script.textContent = '{"/::A":{"n":1}}';
    document.body.append(script);
    const query = vi.spyOn(document, "querySelectorAll");
    const first = serverState();
    expect(first).toEqual({ "/::A": { n: 1 } });
    // The same object while the script is the same: nothing is copied for each model.
    expect(serverState()).toBe(first);
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();
  });

  it("counts the chunks' scripts one after the other, and stops at the first that is missing", () => {
    const add = (id: string, text: string) => {
      const script = document.createElement("script");
      script.type = "application/json";
      script.id = id;
      script.textContent = text;
      document.body.append(script);
    };
    add(STATE_ID, '{"/::A":1}');
    add(`${STATE_ID}-2`, '{"/b::B":2}');
    add(`${STATE_ID}-3`, '{"/c::C":3}');
    add(`${STATE_ID}-5`, '{"/e::E":5}');
    expect(serverState()).toEqual({ "/::A": 1, "/b::B": 2, "/c::C": 3 });
  });

  it("is null when no chunk's script parses, or when there is none", () => {
    expect(serverState()).toBeNull();
    for (const id of [STATE_ID, `${STATE_ID}-2`]) {
      const script = document.createElement("script");
      script.type = "application/json";
      script.id = id;
      script.textContent = "{";
      document.body.append(script);
    }
    expect(serverState()).toBeNull();
  });
});
