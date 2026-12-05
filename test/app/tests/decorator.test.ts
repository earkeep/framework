import { describe, it, expect } from "vitest";
import { container } from "@earkeep/framework";

describe("container decorator", () => {
  it("is a no-op at run time, in case it is imported without the plugin erasing it", () => {
    class Dummy extends HTMLElement {}
    const decorate = container<[], []>() as unknown as (target: unknown, context: unknown) => unknown;
    expect(decorate(Dummy, {})).toBeUndefined();
    expect(Object.getOwnPropertyNames(Dummy)).toEqual(["length", "name", "prototype"]);
  });
});
