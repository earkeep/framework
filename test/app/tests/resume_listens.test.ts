/** Which hosts an event wakes, and the flags that end with a host's sleep, before resuming is configured and with tables that list no events (SSR-30). */
import { describe, it, expect } from "vitest";
import { abandon, configureResume, listens, registry } from "../../../src/resume/client.ts";

const record = (t?: number[]) => ({ v: 7, c: 0, s: 0, p: [], ...(t ? { t } : {}) });

describe("an event that wakes a host (SSR-30)", () => {
  it("is any of the ten, and anything the build never listed, while nothing is configured", () => {
    expect(listens(record(), "click")).toBe(true);
    expect(listens(record(), "zzz")).toBe(true);
    const el = document.createElement("p");
    (el as unknown as Record<string, number>)["~click"] = 1;
    registry().set(el, { ...record(), p: [{ k: 3, a: [], n: 0, e: 1, x: el }] } as never);
    abandon(el);
    expect("~click" in el).toBe(false);
  });

  it("is only the ten for tables that list no events", () => {
    configureResume({ tables: { v: 7, tags: [] } });
    expect(listens(record([10]), "dblclick")).toBe(true);
    expect(listens(record(), "click")).toBe(true);
  });
});
