/** The plugin's side of the overlay design: what it writes for `@container<Provides, Needs>()`, and the build errors
 * when a declaration does not match what the views need. */
import { describe, it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import { viteConfig, type Files } from "./helpers.ts";
import { options, buildProject, fails, appView } from "./overlays_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

describe("what the plugin writes", () => {
  it("erases the decorator and the import of container, and registers the overlay after the view (DI-8)", async () => {
    const { code } = await buildProject({});
    expect(code).not.toContain("@container");
    expect(code).not.toMatch(/\bcontainer\b\s*\(/);
    expect(code).toMatch(/members:\s*\[/);
    expect(code).toContain("AppViewModelImpl");
  });

  it("registers a view's overlay before its element is defined, and again after it", async () => {
    // Defining an element upgrades the ones already in the page, and they set up at once: a lazily loaded provider
    // asked for its view model before its services were registered drew blank (commit ec3f0fed).
    const { code } = await buildProject({}, { ...options, lazyElements: false });
    const registered = [...code.matchAll(/(?:__ekOverlay|registerOverlay)\w*\(AppView, /g)].map((m) => m.index!);
    const defined = code.indexOf("AppView = __ekComponent(AppView");
    expect(defined).toBeGreaterThan(-1);
    expect(registered).toHaveLength(2);
    expect(registered[0]).toBeLessThan(defined);
    expect(registered[1]).toBeGreaterThan(defined);
  });

  it("keeps the other imports of a line that imports container, wherever it stands", async () => {
    const first = await buildProject({
      "src/item_row_view.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
    });
    expect(first.code).toContain("x-item-row");
    const alone = await buildProject({
      "src/item_row_view.ts": `
import { ViewElement, html } from "@earkeep/framework";
import { container } from "@earkeep/framework";
import type { RowViewModel } from "./types";
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
    });
    expect(alone.code).toContain("x-item-row");
    const last = await buildProject({
      "src/item_row_view.ts": `
import { ViewElement, html, container } from "@earkeep/framework";
import type { RowViewModel } from "./types";
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
    });
    expect(last.code).toContain("x-item-row");
  });

  it("writes a manifest of services and views for tests, and the declarations that type mount and story", async () => {
    const { root } = await buildProject({}, { ...options, declarations: "src/earkeep.generated.d.ts" });
    const text = readFileSync(join(root, "src/earkeep.generated.d.ts"), "utf8");
    expect(text).toContain('"x-app": { view: typeof import("./app_view.ts").AppView;');
    expect(text).toContain('needs: [import("./types.ts").Backend]');
    expect(text).toContain('provides: [typeof import("./app.services.ts"), typeof import("./models.ts").RowViewModelImpl]');
    const nested = await buildProject({}, { ...options, declarations: "src/generated/earkeep.d.ts" });
    expect(readFileSync(join(nested.root, "src/generated/earkeep.d.ts"), "utf8")).toContain('typeof import("../app_view.ts").AppView');
    // Written once: a second build with nothing changed leaves the file alone.
    await build({
      ...viteConfig(root, { ...options, declarations: "src/earkeep.generated.d.ts" }),
      mode: "production",
      build: { write: false },
    });
    expect(readFileSync(join(root, "src/earkeep.generated.d.ts"), "utf8")).toBe(text);
  });
});

describe("the Needs of a view must be exactly what it needs", () => {
  it("reports a missing and an unused entry, with the path to the child that needs it (DI-5)", async () => {
    const message = await fails({
      "src/app_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel, Clock } from "./types";
import type { RowViewModelImpl } from "./models";
import "./item_row_view";
@container<[typeof import("./app.services.ts")], [Clock]>()
export class AppView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<p>\${vm.text}</p><x-item-row></x-item-row>\`; }
}
export type Unused = RowViewModelImpl;`,
    });
    expect(message).toContain("AppView (src/app_view.ts): Needs does not match what the view needs");
    expect(message).toContain("missing: Backend (AppViewModelImpl needs it)");
    expect(message).toContain("missing: RowViewModel (its view model < x-item-row)");
    expect(message).toContain("unused: Clock (nothing in AppView or what it renders needs it)");
  });

  it("derives the Needs of a view with no declaration through its template", async () => {
    const message = await fails({
      "index.html": `<!doctype html><html><body><x-shell-app></x-shell-app></body></html>`,
      "src/shell_app.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel } from "./types";
import "./app_view";
@container<[], []>()
export class ShellApp extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<x-app></x-app>\${vm.text}\`; }
}`,
    });
    expect(message).toContain("ShellApp (src/shell_app.ts): Needs does not match what the view needs");
    expect(message).toContain("missing: AppViewModel (its view model)");
    expect(message).toContain("missing: Backend (AppViewModelImpl needs it < x-app)");
  });
});

describe("what a Provides or Needs entry may be", () => {
  const services = `typeof import("./app.services.ts"), RowViewModelImpl`;
  const cases: [string, string, string, Files?][] = [
    [
      "a Provides entry that is not an exported class",
      appView("@container<[Backend], [Backend]>()"),
      "Provides names Backend, which is not an exported class",
    ],
    ["a Provides entry of no accepted form", appView("@container<[string], [Backend]>()"), "Provides takes classes"],
    ["a decorator without its two tuples", appView("@container<[RowViewModelImpl]>()"), "@container needs two tuple type arguments"],
    ["a decorator without any type arguments", appView("@container()"), "@container needs two tuple type arguments"],
    [
      "a Needs entry that is not a class or an interface",
      appView(`@container<[${services}], [string]>()`),
      "Needs lists string, which is not a class or an interface",
    ],
    [
      "a Provides function that is not a function",
      appView("@container<[typeof notAFunction], [Backend]>()", "export const notAFunction = 3;"),
      "is neither a class in the scanned sources nor a constructing function",
    ],
    [
      "a constructing function that returns no named type",
      appView("@container<[typeof bare], [Backend]>()", "export const bare = () => 3;"),
      "must return a named interface or class",
    ],
    [
      "a parameter that cannot be injected",
      appView(`@container<[${services}], [Backend]>()`),
      "cannot inject a parameter of type string",
      { "src/app.services.ts": `export { AppViewModelImpl } from "./models";\nexport class Odd { constructor(readonly name: string) {} }` },
    ],
    [
      "a services file outside the scanned sources",
      appView(`@container<[typeof import("./missing.services.ts"), RowViewModelImpl], [Backend]>()`),
      "is not in the scanned sources",
    ],
    [
      "two services that fit one need",
      appView(
        `@container<[typeof import("./app.services.ts"), RowViewModelImpl, TwinViewModel], [Backend]>()`,
        `import type { TwinViewModel } from "./models";`,
      ),
      "is provided twice, by",
      {
        "src/models.ts": `
import type { Backend, AppViewModel, RowViewModel } from "./types";
export class AppViewModelImpl implements AppViewModel {
  constructor(private readonly backend: Backend) {}
  get text() { return this.backend.name; }
}
export class RowViewModelImpl implements RowViewModel { text = "row"; }
export class TwinViewModel implements AppViewModel { text = "twin"; }`,
      },
    ],
  ];
  for (const [title, view, message, more] of cases)
    it(`refuses ${title}`, async () => {
      expect(await fails({ "src/app_view.ts": view, ...more })).toContain(message);
    });
});

describe("a service shared through one services file", () => {
  it("builds when two services files export * the file that holds it", async () => {
    const { code } = await buildProject({
      "src/shared.services.ts": `export { AppViewModelImpl } from "./models";`,
      "src/app.services.ts": `import type { Clock } from "./types";\nexport * from "./shared.services.ts";\nexport const clock = (): Clock => ({ now: () => 1 });`,
      "src/other.services.ts": `import type { Clock } from "./types";\nexport * from "./shared.services.ts";\nexport const other = (): Clock => ({ now: () => 2 });`,
    });
    expect(code).toContain("AppViewModelImpl");
  });
});

describe("a view loaded lazily", () => {
  it("starts loading its services file with it", async () => {
    const { code } = await buildProject({
      "index.html": `<!doctype html><html><body><x-shell></x-shell></body></html>`,
      "src/shell_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel, Backend } from "./types";
import type { AppViewModelImpl } from "./models";
@container<[AppViewModelImpl], [Backend]>()
export class ShellView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<x-app></x-app>\${vm.text}\`; }
}`,
    });
    expect(code).toContain(".then(([m]) => m)");
    expect(code).toContain("app.services");
  });
});
