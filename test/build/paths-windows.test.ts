/** The plugin's one form of a file path (src/vite/paths.ts), with Windows' node:path: TypeScript's file names and
 * Vite's ids use forward slashes there too, so every key the plugin makes has to. */
import { describe, it, expect, vi } from "vitest";

vi.mock("node:path", async () => {
  const { win32 } = await vi.importActual<typeof import("node:path")>("node:path");
  return { ...win32, default: win32 };
});

describe("filePath on Windows", () => {
  it("gives an absolute path with forward slashes, as TypeScript and Vite name the file", async () => {
    const { filePath } = await import("../../src/vite/paths.ts");
    expect(filePath("D:\\a\\earkeep\\apps\\desktop\\src\\shell\\app.container.ts")).toBe(
      "D:/a/earkeep/apps/desktop/src/shell/app.container.ts",
    );
    expect(filePath("D:/a/earkeep", "src\\App.ts")).toBe("D:/a/earkeep/src/App.ts");
    expect(filePath("D:/a/earkeep/src/App.ts")).toBe(filePath("D:\\a\\earkeep\\src\\App.ts"));
  });
});
