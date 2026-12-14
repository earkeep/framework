import { describe, expect, it, vi } from "vitest";
import { html, spread } from "@earkeep/framework";
import { RestButton } from "../src/spread/rest_button";
import { TemplateHost } from "../src/templates/template_host";
import { PropsOnly } from "../src/events/held_view";
import { mount, render, settle } from "./helpers";

void PropsOnly;
void RestButton;

describe("a function that reaches a prop at run time (BLD-13)", () => {
  it("is warned about once for the prop, and the prop is still set", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const tag = (PropsOnly as unknown as { tag: string }).tag;
      const fn = () => {};
      const first = mount<HTMLElement & { label: unknown }>(tag, (e) => (e.label = fn));
      await settle();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toMatch(new RegExp(`<${tag}>\\.label was given a function[\\s\\S]*BLD-13`));
      expect(first.label).toBe(fn);
      mount<HTMLElement & { label: unknown }>(tag, (e) => (e.label = fn));
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("is not warned about for data", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mount<HTMLElement & { label: unknown }>((PropsOnly as unknown as { tag: string }).tag, (e) => (e.label = "text"));
      await settle();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("is warned about when a spread brings it under a key the element does not declare", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const vm = { render: () => html`<x-rest-button ${spread({ onGo: () => {}, "data-x": 1 })}></x-rest-button>` };
      render(TemplateHost, vm as never);
      await settle();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toMatch(/\.onGo was given a function/);
    } finally {
      warn.mockRestore();
    }
  });
});
