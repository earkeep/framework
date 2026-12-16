/** The annotation files (src/vite/annotations.ts) directly, without the dev server. */
import { describe, it, expect, afterAll, vi } from "vitest";
import { existsSync, realpathSync, writeFileSync, mkdirSync, symlinkSync, rmSync } from "node:fs";
import { join } from "node:path";
import { AnnotationStore, formatAnnotation, parseAnnotation, type AnnotationInput } from "../../src/vite/annotations.ts";
import { cleanup, recordMessages, startDev, waitUntil, writeFile, writeProject, writeUntil } from "./helpers.ts";

// Ids come from these bytes: zeros give "aaaaaa" twice (a collision), then 0xff gives "w00000".
const bytes = [0, 0, 255];
vi.mock("node:crypto", async (original) => ({
  ...(await original<typeof import("node:crypto")>()),
  randomBytes: (n: number) => Buffer.alloc(n, bytes.length > 1 ? bytes.shift()! : bytes[0]),
}));

afterAll(cleanup);

const input: AnnotationInput = {
  canvas: "Components/Todo list",
  story: "WithItems",
  file: "src/todos/todo_list.stories.ts",
  target: { steps: [0], point: { x: 1, y: 2 } },
  shownAs: {},
  component: [],
  element: "p",
  path: "x-todo-list > p",
  text: "",
  feedback: "",
};

describe("annotation files", () => {
  it("parses only files with the metadata comment and valid JSON", () => {
    expect(parseAnnotation("# just markdown")).toBeNull();
    expect(parseAnnotation("<!-- earkeep:annotation\n{broken\n-->")).toBeNull();
    const a = { ...input, id: "x", created: "2026-01-01" };
    expect(parseAnnotation(formatAnnotation(a))).toEqual(a);
  });

  it("formats an annotation without component, text or feedback", () => {
    const md = formatAnnotation({ ...input, id: "x", created: "now" });
    expect(md).toContain("## `p`");
    expect(md).toContain("**Shown as:** default");
    expect(md).not.toContain("**Component:**");
    expect(md).not.toContain("**Text:**");
    expect(md).toContain("(none)");
  });
});

describe("the store", () => {
  // The watcher reports files under the real path of the project (/private/var/... for /var/... on macOS).
  it("knows its files by their real path, deleted or not, with or without the folder", () => {
    const root = writeProject({});
    const link = `${root}-link`;
    symlinkSync(root, link);
    const store = new AnnotationStore(link, ".earkeep");
    const gone = join(root, ".earkeep", "gone.md");
    expect(store.contains(gone)).toBe(true);
    mkdirSync(join(root, ".earkeep"));
    writeFileSync(gone, "x");
    expect(store.contains(gone)).toBe(true);
    expect(store.contains(join(link, ".earkeep", "gone.md"))).toBe(true);
    expect(store.contains(join(root, "src", "a.ts"))).toBe(false);
    rmSync(link);
  });

  it("lists nothing without a folder", () => {
    expect(new AnnotationStore(writeProject({}), ".earkeep").list()).toEqual([]);
  });

  it("keeps a story file given relative to the project as it is", () => {
    const store = new AnnotationStore(writeProject({}), ".earkeep");
    expect(store.add({ ...input, file: "src/y.stories.ts" }).file).toBe("src/y.stories.ts");
  });

  it("picks a fresh id when one is taken, lists by creation, skips other files, and removes", () => {
    const root = writeProject({});
    const store = new AnnotationStore(root, ".earkeep");
    mkdirSync(store.dir, { recursive: true });
    writeFileSync(join(store.dir, "aaaaaa.md"), formatAnnotation({ ...input, id: "aaaaaa", created: "2000-01-01" }));
    writeFileSync(join(store.dir, "notes.txt"), "not an annotation");
    writeFileSync(join(store.dir, "loose.md"), "# no metadata");
    const added = store.add({ ...input, file: join(root, "src/x.stories.ts") });
    expect(added.id).toBe("w00000");
    expect(added.file).toBe("src/x.stories.ts");
    expect(store.list().map((a) => a.id)).toEqual(["aaaaaa", "w00000"]);

    expect(store.remove("../escape")).toBe(false);
    expect(store.remove("missing")).toBe(false);
    expect(store.remove("w00000")).toBe(true);
    expect(existsSync(join(store.dir, "w00000.md"))).toBe(false);
    expect(store.contains(store.dir)).toBe(true);
    expect(store.contains(join(store.dir, "aaaaaa.md"))).toBe(true);
    expect(store.contains(join(root, "src"))).toBe(false);
  });
});

describe("the dev server watching the folder (GAL-15)", () => {
  it("tells its pages when a file is added to the folder, which did not exist, and when it is deleted again (GAL-15)", async () => {
    const root = realpathSync(writeProject({ "index.html": "<!doctype html><html><body></body></html>" }));
    const dev = await startDev(root);
    try {
      const messages = recordMessages(dev);
      const told = () => messages.count("custom", "earkeep:annotations");
      const file = join(root, ".earkeep", "aaaaaa.md");
      // The folder does not exist yet, so the watcher may still be setting itself up when the file lands, and then reports
      // nothing for it: write again until it does.
      await writeUntil(root, ".earkeep/aaaaaa.md", "a comment", () => told() >= 1, "the watcher to report the new file");
      const added = told();
      const unlinked = new Promise((resolve) => dev.watcher.once("unlink", resolve));
      rmSync(file);
      // The plugin's own listener was registered first, so it has run by the time this one resolves.
      await unlinked;
      await waitUntil(() => told() > added, "the watcher to report the deleted file");
      // The event for a file outside the folder is not one of the pages' concern.
      const before = told();
      writeFile(root, "notes.md", "not a comment");
      await waitUntil(() => dev.watcher.getWatched()[root]?.includes("notes.md") ?? false, "the watcher to know notes.md");
      expect(told()).toBe(before);
    } finally {
      await dev.close();
    }
  });
});
