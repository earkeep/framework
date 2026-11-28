import { describe, expect, it } from "vitest";
import { spread } from "@earkeep/framework";

describe("spread", () => {
  it("writes each attribute, a bare one for true, none for false, null or undefined", () => {
    const el = document.createElement("li");
    spread({ "data-act": "open", "data-id": 3, hidden: true, disabled: false, title: null, lang: undefined })(el);
    expect(el.getAttribute("data-act")).toBe("open");
    expect(el.getAttribute("data-id")).toBe("3");
    expect(el.getAttribute("hidden")).toBe("");
    expect(el.hasAttribute("disabled")).toBe(false);
    expect(el.hasAttribute("title")).toBe(false);
    expect(el.hasAttribute("lang")).toBe(false);
  });

  it("takes off what the last record named and this one does not, and leaves other attributes alone", () => {
    const el = document.createElement("li");
    el.setAttribute("class", "row");
    spread({ "data-act": "open", "data-id": "1" })(el);
    const next = spread({ "data-act": "close" });
    next(null);
    next(el);
    expect(el.getAttribute("data-act")).toBe("close");
    expect(el.hasAttribute("data-id")).toBe(false);
    expect(el.getAttribute("class")).toBe("row");
  });
});
