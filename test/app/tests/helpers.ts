import { afterEach } from "vitest";
import { flush } from "@earkeep/framework/testing";

afterEach(async () => {
  document.body.replaceChildren();
  document.querySelectorAll("script#earkeep-state").forEach((s) => s.remove());
  document.documentElement.removeAttribute("data-earkeep-render");
  await settle();
});

/** Let pending promises, starts and re-renders run. */
export async function settle(rounds = 5) {
  for (let i = 0; i < rounds; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flush();
  }
}

/** Create an element by tag, let `setup` set props before it connects, and append it. */
export function mount<T extends HTMLElement = HTMLElement>(
  tag: string,
  setup?: (el: T) => void,
  parent: ParentNode = document.body,
): T {
  const el = document.createElement(tag) as T;
  setup?.(el);
  parent.append(el);
  return el;
}

/** An empty root view element with a container, already connected. */
export function mountRoot(parent: ParentNode = document.body) {
  return mount("x-test-root", undefined, parent);
}

/** Errors thrown or reported while running `fn` (custom element callbacks report rather than throw). */
export function captureErrors(fn: () => void): unknown[] {
  const errors: unknown[] = [];
  const onError = (e: ErrorEvent) => {
    errors.push(e.error ?? e.message);
    e.preventDefault();
  };
  window.addEventListener("error", onError);
  try {
    fn();
  } catch (e) {
    errors.push(e);
  } finally {
    window.removeEventListener("error", onError);
  }
  return errors;
}

export const text = (root: ParentNode | null | undefined, selector?: string) =>
  ((selector ? root?.querySelector(selector) : root) as Element | null)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
