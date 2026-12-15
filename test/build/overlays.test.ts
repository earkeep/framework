/** The plugin's side of the overlay design: what it writes for `@container<Provides, Needs>()`, and the build errors
 * when a declaration does not match what the views need. */
import { describe, it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import earkeep from "../../src/vite/index.ts";
import { cleanup, viteConfig, writeProject, type Files } from "./helpers.ts";
import type { EarkeepOptions } from "../../src/vite/index.ts";

afterAll(cleanup);

const base: Files = {
  "index.html": `<!doctype html><html><body><x-app></x-app></body></html>`,
  "src/types.ts": `
export interface Backend { readonly name: string }
export interface AppViewModel { readonly text: string }
export interface RowViewModel { readonly text: string }
export interface Clock { now(): number }`,
  "src/models.ts": `
import type { Backend, AppViewModel, RowViewModel } from "./types";
export class AppViewModelImpl implements AppViewModel {
  constructor(private readonly backend: Backend) {}
  get text() { return this.backend.name; }
}
export class RowViewModelImpl implements RowViewModel { text = "row"; }`,
  "src/app.services.ts": `
import type { Clock } from "./types";
export { AppViewModelImpl } from "./models";
export const clock = (): Clock => ({ now: () => 1 });`,
  "src/app_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel, Backend } from "./types";
import type { RowViewModelImpl } from "./models";
import "./item_row_view";
@container<[typeof import("./app.services.ts"), typeof RowViewModelImpl], [Backend]>()
export class AppView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<p>\${vm.text}</p><x-item-row></x-item-row>\`; }
}`,
  "src/item_row_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
};

const options: EarkeepOptions = { boundaries: ["Backend"] };

async function buildProject(files: Files, opts: EarkeepOptions = options) {
  const root = writeProject({ ...base, ...files });
  const result = await build({ ...viteConfig(root, opts), mode: "production", build: { write: false, minify: false } });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
  const html = outputs.find((o) => o.fileName === "index.html");
  return {
    root,
    code: outputs.map((o) => ("code" in o ? o.code : "")).join("\n"),
    html: html && "source" in html ? String(html.source) : "",
    files: outputs.map((o) => o.fileName),
  };
}

const fails = (files: Files, opts: EarkeepOptions = options) =>
  buildProject(files, opts).then(
    () => "",
    (e: Error) => e.message,
  );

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

describe("a root the entry appends, named by the root option", () => {
  const appended = { "index.html": `<!doctype html><html><body></body></html>` };

  it("is checked as the root is: its Needs are the boundaries and nothing else (DI-17)", async () => {
    await expect(buildProject(appended, { ...options, root: "AppView" })).resolves.toBeDefined();
    const message = await fails(appended, { root: "AppView" });
    expect(message).toContain(
      "Backend (AppViewModelImpl needs it) is provided nowhere on the path, and is not one of the app's boundaries.",
    );
  });

  it("must be a view of the project, and must declare what it provides", async () => {
    expect(await fails(appended, { ...options, root: "NoSuchView" })).toContain("The root view NoSuchView");
    const message = await fails(
      {
        ...appended,
        "src/plain_view.ts": `
import { ViewElement, html } from "@earkeep/framework";
import type { AppViewModel } from "./types";
export class PlainView extends ViewElement<AppViewModel> { render(vm: AppViewModel) { return html\`<b>\${vm.text}</b>\`; } }`,
      },
      { ...options, root: "PlainView" },
    );
    expect(message).toContain("PlainView is the root view, so it must declare what it provides");
  });
});

describe("what the page preloads for its root", () => {
  type Hooks = {
    configResolved(c: object): void;
    load(this: { error(m: string): never }, id: string): string | null;
    generateBundle: { handler(this: object, o: object, bundle: object): void };
  };
  const chunk = (fileName: string, imports: string[], moduleIds: string[] = []) => ({ type: "chunk", fileName, imports, moduleIds });
  const html = (source: string) => ({ type: "asset", fileName: "index.html", source });
  const forRoot = (b: Files, opts: EarkeepOptions = { ...options, root: "AppView" }) => {
    const root = writeProject({ ...base, ...b });
    const plugin = earkeep(opts) as unknown as Hooks;
    plugin.configResolved({ root, base: "/", mode: "production", command: "build", isProduction: true, server: { port: 5173 } });
    plugin.load.call(
      {
        error: (m: string): never => {
          throw new Error(m);
        },
      },
      "\0earkeep:registry",
    );
    return { plugin, root };
  };

  it("lists the chunks that hold the root and its services, and what they load, once each", () => {
    const { plugin, root } = forRoot({});
    const bundle = {
      "assets/main.js": chunk("assets/main.js", ["assets/shared.js"]),
      "assets/root.js": chunk("assets/root.js", ["assets/shared.js", "assets/deep.js"], [join(root, "src/app_view.ts")]),
      "assets/services.js": chunk("assets/services.js", ["assets/deep.js"], [`${join(root, "src/app.services.ts")}?used`]),
      "assets/shared.js": chunk("assets/shared.js", []),
      "assets/deep.js": chunk("assets/deep.js", ["assets/missing.js"]),
      "assets/logo.png": { type: "asset", fileName: "assets/logo.png" },
      "assets/bare.js": { type: "chunk", fileName: "assets/bare.js", moduleIds: [join(root, "src/app_view.ts")] },
      "index.html": html(
        `<html><head><script src="/assets/main.js"></script><link rel="modulepreload" href="/assets/shared.js"></head></html>`,
      ),
    };
    plugin.generateBundle.handler.call({}, {}, bundle);
    const text = bundle["index.html"].source;
    expect(text).toContain('<link rel="modulepreload" crossorigin href="/assets/root.js">');
    expect(text).toContain('<link rel="modulepreload" crossorigin href="/assets/deep.js">');
    expect(text).toContain('<link rel="modulepreload" crossorigin href="/assets/services.js">');
    // Already in the page: the entry's script, and a chunk Vite preloads.
    expect(text.match(/assets\/shared\.js/g)).toHaveLength(1);
    expect(text.match(/assets\/deep\.js/g)).toHaveLength(1);
  });

  it("leaves a page alone when there is nothing to add, no root, or no page", () => {
    const { plugin, root } = forRoot({});
    const only = { "assets/root.js": chunk("assets/root.js", [], [join(root, "src/app_view.ts")]), "index.html": html(`<head></head>`) };
    const nothing = { ...only, "index.html": html(`<head><script src="/assets/root.js"></script></head>`) };
    plugin.generateBundle.handler.call({}, {}, nothing);
    expect(nothing["index.html"].source).toBe(`<head><script src="/assets/root.js"></script></head>`);
    plugin.generateBundle.handler.call({}, {}, { "assets/root.js": only["assets/root.js"] });
    plugin.generateBundle.handler.call({}, {}, { "index.html": { type: "asset", fileName: "index.html", source: new Uint8Array() } });
    const rootless = forRoot({ "index.html": "<html><body></body></html>" }, options);
    const page = html(`<head></head>`);
    rootless.plugin.generateBundle.handler.call({}, {}, { ...only, "index.html": page });
    expect(page.source).toBe("<head></head>");
  });
});

describe("the manifest", () => {
  it("lists every service, view and services file as data, with the keys a test names them by", async () => {
    const { code } = await buildProject({
      "src/pill.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Pill extends UIElement<{ label: string }> {
  render({ label }: { label: string }) { return html\`<i>\${label}</i>\`; }
}`,
      "src/probe.ts": `import manifest from "virtual:earkeep/manifest"; console.log(JSON.stringify(manifest));`,
      "index.html": `<!doctype html><html><body><x-app></x-app><script type="module" src="/src/probe.ts"></script></body></html>`,
    });
    const json = /console\.log\(JSON\.stringify\((\{.*\})\)\)/s.exec(code)?.[1] ?? /JSON\.stringify\((\{.*?\})\)\)/s.exec(code)?.[1];
    expect(json).toBeDefined();
    const manifest = JSON.parse(JSON.stringify(eval(`(${json})`)));
    expect(Object.keys(manifest.views)).toContain("x-app");
    expect(manifest.views["x-app"]).toMatchObject({ name: "AppView", declared: true, children: ["x-item-row"] });
    expect(Object.values(manifest.services).map((s) => (s as { name: string }).name)).toEqual(
      expect.arrayContaining(["AppViewModelImpl", "RowViewModelImpl", "clock"]),
    );
    expect(Object.keys(manifest.files)).toEqual(["app.services"]);
    // A UI element has no view model, and neither has a view whose model is external.
    expect(manifest.views["x-pill"].vm).toBeNull();
    expect(manifest.views["x-app"].vm).toBe("types#AppViewModel");
  });

  it("leaves out the view model of a view whose model is external, an ancestor providing it as the page runs", async () => {
    const { code } = await buildProject(
      {
        "src/probe.ts": `import manifest from "virtual:earkeep/manifest"; console.log(JSON.stringify(manifest.views["x-item-row"]));`,
        "src/item_row_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
        "index.html": `<!doctype html><html><body><x-app></x-app><script type="module" src="/src/probe.ts"></script></body></html>`,
      },
      { ...options, external: ["RowViewModel"] },
    );
    expect(code).toContain('"vm": null');
  });

  it("lists an external view model in its own view's Needs, and does not ask the views above to list it", async () => {
    const files = {
      "src/probe.ts": `import "./app_view"; import "./item_row_view";`,
      "src/app_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel, Backend } from "./types";
import "./item_row_view";
@container<[typeof import("./app.services.ts")], [Backend]>()
export class AppView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<p>\${vm.text}</p><x-item-row></x-item-row>\`; }
}`,
      "src/item_row_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
@container<[], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
    };
    await expect(buildProject(files, { ...options, external: ["RowViewModel"] })).resolves.toBeDefined();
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

describe("what a root may need", () => {
  it("is only the boundaries: another need is provided nowhere on the path (DI-17)", async () => {
    const message = await fails({}, {});
    expect(message).toContain(
      "Backend (AppViewModelImpl needs it) is provided nowhere on the path, and is not one of the app's boundaries.",
    );
  });

  it("says where it lives when a view off the path provides it", async () => {
    const message = await fails({
      "src/types.ts": `
export interface Backend { readonly name: string }
export interface AppViewModel { readonly text: string }
export interface RowViewModel { readonly text: string }
export interface Clock { now(): number }
export interface FaceViewModel { readonly text: string }`,
      "src/models.ts": `
import type { Backend, AppViewModel, RowViewModel, FaceViewModel } from "./types";
export class AppViewModelImpl implements AppViewModel {
  constructor(private readonly backend: Backend) {}
  get text() { return this.backend.name; }
}
export class RowViewModelImpl implements RowViewModel { text = "row"; }
export class FaceViewModelImpl implements FaceViewModel { text = "face"; }`,
      "src/app_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel, Backend, FaceViewModel } from "./types";
import type { RowViewModelImpl } from "./models";
import "./item_row_view";
import "./clock_panel_view";
@container<[typeof import("./app.services.ts"), RowViewModelImpl], [Backend, FaceViewModel]>()
export class AppView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<x-item-row></x-item-row><x-clock-face></x-clock-face><x-clock-panel></x-clock-panel>\`; }
}`,
      "src/clock_panel_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel, FaceViewModel } from "./types";
import type { FaceViewModelImpl } from "./models";
import "./clock_face_view";
@container<[FaceViewModelImpl], [RowViewModel]>()
export class ClockPanelView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<x-clock-face></x-clock-face>\`; }
}`,
      "src/clock_face_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { FaceViewModel } from "./types";
@container<[], [FaceViewModel]>()
export class ClockFaceView extends ViewElement<FaceViewModel> {
  render(vm: FaceViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
    });
    expect(message).toContain("FaceViewModel (its view model < x-clock-face) is provided nowhere on the path");
    expect(message).toContain("FaceViewModel lives in the overlay of <x-clock-panel>, which is not on the path.");
  });
});

/** AppView with `decl` as its declaration and `extra` declared beside it. */
const appView = (decl: string, extra = "") => `
import { ViewElement, container, html } from "@earkeep/framework";
import type { AppViewModel, Backend } from "./types";
import type { RowViewModelImpl } from "./models";
import "./item_row_view";
${extra}
${decl}
export class AppView extends ViewElement<AppViewModel> {
  render(vm: AppViewModel) { return html\`<p>\${vm.text}</p><x-item-row></x-item-row>\`; }
}`;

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

describe("a service exported by two services files", () => {
  it("is refused when they do not nest (DI-6)", async () => {
    const message = await fails({
      "src/app_view.ts": appView(`@container<[typeof import("./app.services.ts"), RowViewModelImpl], [Backend]>()`),
      "src/other.services.ts": `import type { Clock } from "./types";\nexport { AppViewModelImpl } from "./models";\nexport const other = (): Clock => ({ now: () => 2 });`,
    });
    expect(message).toContain("is in two services files that are not nested");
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

describe("a constructing function provided on its own", () => {
  it("is built by the overlay and named for a test by its key", async () => {
    const { code } = await buildProject({
      "src/app_view.ts": appView(
        "@container<[AppViewModelImpl, RowViewModelImpl, typeof tick], [Backend]>()",
        `import type { AppViewModelImpl } from "./models";\nimport type { Clock } from "./types";\nexport const tick = (): Clock => ({ now: () => 3 });`,
      ),
    });
    expect(code).toContain(`"kind": "fn"`);
    expect(code).toContain(`markFunction(tick, "app_view#tick")`);
  });
});

describe("the report of derived Needs", () => {
  it("prints, for each view, the declaration that would match, with the reason for each need", async () => {
    const root = writeProject({
      ...base,
      "src/fns.ts": `import type { Clock } from "./types";\nexport const stamp = (): Clock => ({ now: () => 5 });`,
      "src/nested/box_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type * as t from "../types";
import type * as f from "../fns";
@container<[typeof import("../app.services.ts"), typeof f.stamp], [t.Backend]>()
export class BoxView extends ViewElement<t.AppViewModel> {
  render(vm: t.AppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
      "src/pill.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Pill extends UIElement<{ label: string }> {
  render({ label }: { label: string }) { return html\`<i>\${label}</i>\`; }
}`,
      "src/plain_view.ts": `
import { ViewElement, html } from "@earkeep/framework";
export interface PlainViewModel { readonly text: string }
export class PlainView extends ViewElement<PlainViewModel> {
  render(vm: PlainViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
    });
    const reportOptions = { ...options, external: ["PlainViewModel"] };
    const plugin = earkeep(reportOptions) as unknown as { api: { report(): string } };
    await build({ ...viteConfig(root, reportOptions, { plugins: [plugin as never] }), mode: "production", build: { write: false } });
    const text = plugin.api.report();
    expect(text).toContain("AppView (src/app_view.ts)");
    expect(text).toContain('@container<[typeof import("./app.services.ts"), typeof RowViewModelImpl], [Backend]>()');
    expect(text).toContain("Backend: AppViewModelImpl needs it");
    expect(text).toContain("ItemRowView (src/item_row_view.ts)");
    expect(text).toContain("@container<[], [RowViewModel]>()");
    // A view in a folder of its own imports the services file from its parent; a function is provided by `typeof`.
    expect(text).toContain('@container<[typeof import("../app.services.ts"), typeof stamp], [Backend]>()');
    // An undeclared view (its view model external) provides nothing; a UI element needs nothing, so it is not listed.
    expect(text).toContain("PlainView (src/plain_view.ts)\n  @container<[], []>()");
    expect(text).not.toContain("Pill");
  });
});

describe("the many ways to name a service", () => {
  it("takes a function declaration, a function twice, a function that returns a class, and a namespace import", async () => {
    const { code } = await buildProject({
      "src/fns.ts": `
import type { Clock } from "./types";
import type { RowViewModelImpl } from "./models";
export function stamp(): Clock { return { now: () => 4 }; }
export const rowOf = (): RowViewModelImpl => ({ text: "made" });`,
      "src/app_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type * as t from "./types";
import type * as m from "./models";
import type * as f from "./fns";
import "./item_row_view";
@container<[m.AppViewModelImpl, typeof f.stamp, typeof f.rowOf], [t.Backend]>()
export class AppView extends ViewElement<t.AppViewModel> {
  render(vm: t.AppViewModel) { return html\`<p>\${vm.text}</p><x-item-row></x-item-row>\`; }
}`,
      "src/item_row_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
import type * as f from "./fns";
@container<[typeof f.stamp], [RowViewModel]>()
export class ItemRowView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<b>\${vm.text}</b>\`; }
}`,
    });
    expect(code).toContain(`markFunction(stamp, "fns#stamp")`);
    expect(code).toContain(`markFunction(rowOf, "fns#rowOf")`);
  });

  it("takes a services file that is a script, and names a Needs entry through a namespace", async () => {
    const { code } = await buildProject({
      "src/empty.services.ts": `const nothing = 1;`,
      "src/app_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type * as t from "./types";
import type { RowViewModelImpl } from "./models";
import "./item_row_view";
@container<[typeof import("./empty.services.ts"), typeof import("./app.services.ts"), RowViewModelImpl], [t.Backend]>()
export class AppView extends ViewElement<t.AppViewModel> {
  render(vm: t.AppViewModel) { return html\`<p>\${vm.text}</p><x-item-row></x-item-row>\`; }
}`,
    });
    expect(code).toContain("x-app");
  });

  it("refuses an export of a services file that is not a service (DI-3)", async () => {
    const message = await fails({ "src/odd.services.ts": `export const answer = 42;` });
    expect(message).toContain(
      "answer (exported by src/odd.services.ts) is neither a class in the scanned sources nor a constructing function",
    );
  });

  it("allows a boundary written as a prefix", async () => {
    expect(await fails({}, { boundaries: ["types#*"] })).toBe("");
  });

  it("allows two views that render each other", async () => {
    const message = await fails({
      "src/tree_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
import "./app_view";
import "./branch_view";
@container<[], [RowViewModel]>()
export class TreeView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<x-branch></x-branch><x-item-row></x-item-row>\${vm.text}\`; }
}`,
      "src/branch_view.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { RowViewModel } from "./types";
import "./tree_view";
@container<[], [RowViewModel]>()
export class BranchView extends ViewElement<RowViewModel> {
  render(vm: RowViewModel) { return html\`<x-tree></x-tree>\${vm.text}\`; }
}`,
    });
    expect(message).toBe("");
  });

  it("is not troubled by a class that implements what cannot be resolved", async () => {
    const { code } = await buildProject({ "src/odd.ts": `export class Odd implements Missing {}` });
    expect(code).toContain("x-app");
  });
});

describe("the interfaces a test names with fake<T>()", () => {
  const probe = (body: string) => ({
    "index.html": `<!doctype html><html><body><x-app></x-app><script type="module" src="/tests/probe.ts"></script></body></html>`,
    "tests/probe.ts": body,
  });

  it("are written as the token of the interface, and only in a file that imports the testing module", async () => {
    const { code } = await buildProject(
      probe(`
import { fake } from "@earkeep/framework/testing";
import type { Backend } from "../src/types";
const pass = <T,>(x: T) => x;
export const a = fake<Backend>({ name: "b", load: async () => [] });
export const b = pass<Backend>({ name: "c", load: async () => [] });`),
    );
    expect(code).toMatch(/fake\("types#Backend",/);
  });

  it("leave a file alone that imports the testing module and names no interface", async () => {
    const { code } = await buildProject(
      probe(`
import { testServices } from "@earkeep/framework/testing";
export const none = testServices({});`),
    );
    expect(code).toContain("fakes");
  });

  it("must name a class or an interface", async () => {
    const message = await fails(
      probe(`
import { fake } from "@earkeep/framework/testing";
export const bad = fake<string>("x");`),
    );
    expect(message).toContain("fake<string>() in");
    expect(message).toContain("the type argument must be a named interface or class");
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
