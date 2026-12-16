import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { chrome, cleanup, closeChrome, editFile, recordMessages, startDev, waitUntil, writeFile, writeProject } from "./helpers.ts";

const app = join(import.meta.dirname, "../app");
let root: string;
let server: Awaited<ReturnType<typeof startDev>>;
let page: Page;
let messages: ReturnType<typeof recordMessages>;
const errors: string[] = [];

const gallery = (query = "") => `${server.url}/__gallery${query}`;

beforeAll(async () => {
  root = writeProject({});
  // Without a tsconfig the framework's types do not resolve in the copy, so the bound view (it needs an element's declared events) stays out.
  cpSync(join(app, "src"), join(root, "src"), {
    recursive: true,
    filter: (from) => !from.endsWith("bind_host.ts") && !from.endsWith("private_state.ts"),
  });
  cpSync(join(app, "index.html"), join(root, "index.html"));
  server = await startDev(root, {
    external: ["asyncinject/*", "templates/*", "jsx/*", "lifetimes/*"],
    gallery: { picks: { theme: ["light", "dark"], platform: ["macos", "windows"] } },
  });
  messages = recordMessages(server);
  page = await (await chrome()).newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
}, 60_000);

afterAll(async () => {
  await page?.close();
  await server?.close();
  await closeChrome();
  cleanup();
});

async function openCanvas(title: string, query = "") {
  // The dev server reloads the page when a test writes a source file; on a loaded machine that reload can land
  // after the goto below has begun, which Playwright reports as an interrupted navigation. Go again: nothing else.
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto(gallery(`?canvas=${encodeURIComponent(title)}${query}`));
      break;
    } catch (error) {
      if (attempt >= 3 || !/interrupted by another navigation|ERR_ABORTED/.test(String(error))) throw error;
    }
  }
  await page.waitForFunction(() => document.documentElement.dataset.earkeepCanvas === "ready");
}

describe("the index", () => {
  it("lists every canvas grouped by the first segment of the title (GAL-1)", async () => {
    await page.goto(gallery());
    await page.waitForSelector(".ek-index a");
    const groups = await page.locator(".ek-index h2").allTextContents();
    expect(groups).toEqual(expect.arrayContaining(["Components"]));
    const links = await page.locator(".ek-index a").allTextContents();
    expect(links.join("|")).toMatch(/Todo item.*Todo list/);
  });

  it("opens a canvas from the index", async () => {
    await page.click(".ek-index a:has-text('Todo list')");
    await page.waitForFunction(() => document.documentElement.dataset.earkeepCanvas === "ready");
    expect(new URL(page.url()).searchParams.get("canvas")).toBe("Components/Todo list");
  });
});

describe("a canvas", () => {
  it("lays out rows from the meta, with unlisted stories in Other (GAL-8)", async () => {
    await openCanvas("Components/Todo list");
    const rows = await page
      .locator(".ek-row")
      .evaluateAll((els) =>
        els.map((el) => [el.getAttribute("data-row"), [...el.querySelectorAll(".ek-frame")].map((f) => f.getAttribute("data-story"))]),
      );
    expect(rows).toEqual([
      ["States", ["Empty", "Loading", "WithItems", "WithItemsCompact"]],
      ["Data", ["FromApi"]],
    ]);
  });

  it("renders vm stories, container stories and nested view elements", async () => {
    const frame = (name: string) => page.locator(`.ek-frame[data-story="${name}"] .ek-frame-body`);
    expect(await frame("Loading").textContent()).toContain("Loading");
    expect(await frame("WithItems").locator("x-todo-item").count()).toBe(2);
    await page.waitForFunction(() => document.querySelector('.ek-frame[data-story="FromApi"]')?.textContent?.includes("From the fake API"));
  });

  it("puts variants next to their base in a labelled set (GAL-6)", async () => {
    const set = page.locator(".ek-versions");
    expect(await set.locator(".ek-versions-label").textContent()).toBe("versions");
    expect(await set.locator(".ek-frame").evaluateAll((els) => els.map((e) => e.getAttribute("data-story")))).toEqual([
      "WithItems",
      "WithItemsCompact",
    ]);
    expect(await set.locator(".ek-chip").textContent()).toBe("compact");
  });

  it("draws every frame with the picks as data attributes, from URL parameters (GAL-12)", async () => {
    await openCanvas("Components/Todo list", "&theme=dark&platform=windows");
    const picks = await page
      .locator(".ek-frame-body")
      .first()
      .evaluate((el) => ({ ...(el as HTMLElement).dataset }));
    expect(picks).toMatchObject({ theme: "dark", platform: "windows" });
  });

  it("D flips the theme on every frame and in the URL", async () => {
    await page.keyboard.press("d");
    expect(await page.locator(".ek-frame-body").first().getAttribute("data-theme")).toBe("light");
    expect(new URL(page.url()).searchParams.get("theme")).toBe("light");
  });

  it("frames ignore input until double-clicked, and Esc leaves (GAL-11)", async () => {
    await openCanvas("Components/Todo list");
    const input = page.locator('.ek-frame[data-story="Empty"] input').first();
    await input.click({ force: true });
    expect(await page.evaluate(() => document.activeElement?.localName)).not.toBe("input");
    await page.locator('.ek-frame[data-story="Empty"] .ek-shield').dblclick();
    expect(await page.locator('.ek-frame[data-story="Empty"]').getAttribute("class")).toContain("ek-active");
    await input.fill("typed in the story");
    expect(await input.inputValue()).toBe("typed in the story");
    await page.keyboard.press("Escape");
    expect(await page.locator('.ek-frame[data-story="Empty"]').getAttribute("class")).not.toContain("ek-active");
  });

  it("wheel pans, Ctrl + wheel zooms, 0 resets and 1 fits", async () => {
    await page.keyboard.press("0");
    const transform = () => page.locator(".ek-world").evaluate((el) => (el as HTMLElement).style.transform);
    expect(await transform()).toBe("translate(0px, 0px) scale(1)");
    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, 100);
    expect(await transform()).toBe("translate(0px, -100px) scale(1)");
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -50);
    await page.keyboard.up("Control");
    expect(await transform()).toMatch(/scale\(1\.6/);
    await page.keyboard.press("1");
    expect(await transform()).not.toMatch(/scale\(1\.6/);
  });

  it("[ and ] go to the previous and next canvas", async () => {
    await openCanvas("Components/Todo list");
    await page.keyboard.press("[");
    await page.waitForFunction(() => new URL(location.href).searchParams.get("canvas") === "Components/Todo item");
    await page.keyboard.press("]");
    await page.waitForFunction(() => new URL(location.href).searchParams.get("canvas") === "Components/Todo list");
  });

  it("? lists the shortcuts", async () => {
    await page.keyboard.press("?");
    expect(await page.locator(".ek-help").textContent()).toContain("Fit the canvas");
    await page.keyboard.press("Escape");
    expect(await page.locator(".ek-help").count()).toBe(0);
  });
});

describe("a single story", () => {
  it("renders alone with no controls, with the picks on the page (GAL-13)", async () => {
    await page.goto(gallery("?story=Components/Todo list/WithItems&theme=dark"));
    await page.waitForFunction(() => document.documentElement.dataset.earkeepStory === "ready");
    expect(await page.locator(".ek-toolbar").count()).toBe(0);
    expect(await page.locator("x-todo-list x-todo-item").count()).toBe(2);
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  });

  it("reports a story that does not exist", async () => {
    await page.goto(gallery("?story=Components/Todo list/Nope"));
    await page.waitForFunction(() => document.documentElement.dataset.earkeepStory === "error");
  });
});

describe("rendering inside a frame", () => {
  it("redirects viewport units and showModal() to the frame (GAL-10)", async () => {
    // No page is open while the files land, so none is reloaded under the test (the page opened next sees the new wiring).
    await page.goto("about:blank");
    const reloads = messages.count("full-reload");
    writeFile(
      root,
      "src/ui/Sheet.ts",
      `
import { UIElement, html, css } from "@earkeep/framework";
export class Sheet extends UIElement<{ open: boolean }> {
  static shadow = true;
  static styles = [css\`.full { height: 100vh; width: 50vw; }\`];
  render({ open }: { open: boolean }) {
    return html\`<div class="full"></div><dialog ref=\${(el: Element | null) => el && open && queueMicrotask(() => (el as HTMLDialogElement).showModal())}>Hi</dialog>\`;
  }
}`,
    );
    writeFile(
      root,
      "src/ui/Sheet.stories.ts",
      `
import type { Meta, UIStory } from "@earkeep/framework/gallery";
import { Sheet } from "./Sheet";
export default { title: "Overlays/Sheet", component: Sheet } satisfies Meta<typeof Sheet>;
export const Open: UIStory<{ open: boolean }> = { props: { open: true }, frameSize: { width: 400, height: 300 } };`,
    );
    // The new files change the wiring: the server scans them and tells the page to reload.
    await waitUntil(() => messages.count("full-reload") > reloads, "the server to scan the Sheet files and tell the page to reload");
    await openCanvas("Overlays/Sheet");
    await page.waitForFunction(() => document.querySelector("x-sheet")?.shadowRoot?.querySelector("dialog")?.open);
    const sizes = await page.locator("x-sheet").evaluate((el) => {
      const full = el.shadowRoot!.querySelector(".full")!.getBoundingClientRect();
      const dialog = el.shadowRoot!.querySelector("dialog")!;
      return { w: Math.round(full.width), h: Math.round(full.height), open: dialog.open, modal: dialog.matches(":modal") };
    });
    expect(sizes).toEqual({ w: 200, h: 300, open: true, modal: false });
  });
});

describe("hot updates", () => {
  it("frames update in place when a component changes", async () => {
    await openCanvas("Components/Todo list");
    await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));
    editFile(root, "src/todos/todo_item.ts", (c) => c.replace(">Edit<", ">Rename<"));
    await page.waitForFunction(
      () => document.querySelector('.ek-frame[data-story="WithItems"] x-todo-item button.edit')?.textContent === "Rename",
    );
    expect(await page.evaluate(() => (window as unknown as { __mark?: number }).__mark)).toBe(1);
  });

  it("the canvas updates when the stories change", async () => {
    editFile(root, "src/todos/todo_list.stories.ts", (c) => c.replace('"Write docs"', '"Write better docs"'));
    await page.waitForFunction(() =>
      document.querySelector('.ek-frame[data-story="WithItems"]')?.textContent?.includes("Write better docs"),
    );
    expect(await page.evaluate(() => (window as unknown as { __mark?: number }).__mark)).toBe(1);
  });
});

describe("annotations", () => {
  it("a comment on an element is saved as a Markdown file (GAL-16)", async () => {
    await openCanvas("Components/Todo list", "&theme=dark");
    await page.keyboard.press("c");
    const label = page.locator('.ek-frame[data-story="WithItems"] x-todo-item').nth(1).locator("label").first();
    const box = (await label.boundingBox())!;
    await page.mouse.click(box.x + box.width - 6, box.y + box.height / 2);
    await page.waitForSelector(".ek-card");
    await page.fill(".ek-card .ek-feedback", "Done items should be struck through.");
    await page.click(".ek-card button.ek-primary");
    await page.waitForSelector(".ek-pin");
    const files = readdirSync(join(root, ".earkeep")).filter((f) => f.endsWith(".md"));
    expect(files).toHaveLength(1);
    const md = readFileSync(join(root, ".earkeep", files[0]), "utf8");
    expect(md).toMatch(/^<!-- earkeep:annotation\n\{.*"canvas":"Components\/Todo list".*\}\n-->/);
    expect(md).toContain("**Canvas:** Components/Todo list");
    expect(md).toContain("**Story:** `WithItems` in `src/todos/todo_list.stories.ts`");
    expect(md).toContain("**Shown as:** theme=dark, platform=macos");
    expect(md).toMatch(/\*\*Component:\*\* `x-todo-item` in `x-todo-list`/);
    expect(md).toMatch(/\*\*Path:\*\* `x-todo-list > .*x-todo-item.*label/);
    expect(md).toContain('**Text:** "Write better docs"');
    expect(md).toMatch(/## `x-todo-item` › `(label|span)/);
    expect(md).toContain("Done items should be struck through.");
  });

  it("pins come back after a reload, and deleting the file removes the pin (GAL-14, GAL-15)", async () => {
    await openCanvas("Components/Todo list");
    // The frames load their views' services as modules, slowly when the machine is busy.
    await page.waitForSelector(".ek-pin", { timeout: 80_000 });
    // The server's watcher has reported the file (the comment's own save) before the test deletes it.
    await waitUntil(() => messages.count("custom", "earkeep:annotations") > 0, "the watcher to report the comment's file");
    const told = messages.count("custom", "earkeep:annotations");
    const file = readdirSync(join(root, ".earkeep")).find((f) => f.endsWith(".md"))!;
    rmSync(join(root, ".earkeep", file));
    // The watcher reports the deletion to the server, which tells the page to load the comments again.
    await waitUntil(() => messages.count("custom", "earkeep:annotations") > told, "the watcher to report the deleted file");
    await page.waitForFunction(() => !document.querySelector(".ek-pin"), undefined, { timeout: 60_000 });
  }, 150_000);

  it("proposed text is recorded when the element's text is edited, and resolving the pin deletes its file (GAL-14)", async () => {
    await page.keyboard.press("c");
    const heading = page.locator('.ek-frame[data-story="Empty"] x-todo-item, .ek-frame[data-story="Loading"] p').first();
    const box = (await heading.boundingBox())!;
    await page.mouse.click(box.x + 2, box.y + box.height / 2);
    await page.waitForSelector(".ek-card .ek-text");
    await page.fill(".ek-card .ek-text", "Fetching your todos…");
    await page.click(".ek-card button.ek-primary");
    await page.waitForSelector(".ek-pin");
    const file = readdirSync(join(root, ".earkeep")).find((f) => f.endsWith(".md"))!;
    expect(readFileSync(join(root, ".earkeep", file), "utf8")).toContain('**Proposed text:** "Fetching your todos…"');
    await page.click(".ek-pin");
    await page.click(".ek-card button:has-text('Resolve')");
    await page.waitForFunction(() => !document.querySelector(".ek-pin"));
    expect(existsSync(join(root, ".earkeep", file))).toBe(false);
  });
});

describe("no errors", () => {
  it("the gallery logged no errors", () => {
    expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
  });
});
