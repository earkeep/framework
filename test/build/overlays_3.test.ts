/** The plugin's side of the overlay design: what it writes for `@container<Provides, Needs>()`, and the build errors
 * when a declaration does not match what the views need. */
import { describe, it, expect, afterAll } from "vitest";
import { join } from "node:path";
import { build } from "vite";
import earkeep from "../../src/vite/index.ts";
import { viteConfig, writeProject, type Files } from "./helpers.ts";
import type { EarkeepOptions } from "../../src/vite/index.ts";
import { base, options, buildProject, fails } from "./overlays_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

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

  it("may be a UI element, which has no ViewModel to declare (DI-17)", async () => {
    await expect(
      buildProject(
        {
          ...appended,
          "src/chip.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Chip extends UIElement<{ label?: string }> { render({ label }: { label?: string }) { return html\`<b>\${label}</b>\`; } }`,
        },
        { ...options, root: "Chip" },
      ),
    ).resolves.toBeDefined();
  });

  it("keeps the root checks for the view a UI element wraps (DI-17)", async () => {
    const shell = `
import { UIElement, html } from "@earkeep/framework";
export class Shell extends UIElement<{ label?: string }> { render() { return html\`<x-app></x-app>\`; } }`;
    const wrapped = await fails(
      { "index.html": `<!doctype html><html><body><x-shell></x-shell></body></html>`, "src/shell.ts": shell },
      {},
    );
    expect(wrapped).toContain("is provided nowhere on the path, and is not one of the app's boundaries");
  });

  it("takes the first view of index.html as the root, past a UI element before it, and checks it (DI-17)", async () => {
    const header = `
import { UIElement, html } from "@earkeep/framework";
export class SiteHeader extends UIElement<{ label?: string }> { render() { return html\`<b></b>\`; } }`;
    const page = {
      "index.html": `<!doctype html><html><body><x-site-header></x-site-header><x-app></x-app></body></html>`,
      "src/site_header.ts": header,
    };
    expect(await fails(page, {})).toContain("is provided nowhere on the path, and is not one of the app's boundaries");
  });

  it("loads what index.html names beside the root the root option names, and checks each view among them (DI-17)", async () => {
    const header = `
import { UIElement, html } from "@earkeep/framework";
export class SiteHeader extends UIElement<{ label?: string }> { render() { return html\`<b></b>\`; } }`;
    const named = {
      "index.html": `<!doctype html><html><body><x-site-header></x-site-header></body></html>`,
      "src/site_header.ts": header,
    };
    const { code } = await buildProject(named, { ...options, root: "AppView", serverRender: false });
    expect(code).toContain("SiteHeader");
    // Another view in the page is a top-level view like the root: its needs are the boundaries and nothing else, and it declares.
    const pane = (decl: string) => `
import { ViewElement, container, html } from "@earkeep/framework";
export interface OtherPaneViewModel { readonly rows: number }
${decl}
export class OtherPane extends ViewElement<OtherPaneViewModel> { render(vm: OtherPaneViewModel) { return html\`<i>\${vm.rows}</i>\`; } }`;
    const second = (decl: string) => ({
      "index.html": `<!doctype html><html><body><x-app></x-app><x-other-pane></x-other-pane></body></html>`,
      "src/other_pane.ts": pane(decl),
    });
    expect(await fails(second("@container<[], [OtherPaneViewModel]>()"), options)).toContain(
      "OtherPaneViewModel (its view model) is provided nowhere on the path, and is not one of the app's boundaries",
    );
    // Undeclared: one error for it, not two.
    const undeclared = await fails(second(""), options);
    expect(undeclared).toContain("no @container declaration, and nothing else builds OtherPaneViewModel");
    expect(undeclared).not.toContain("so it must declare what it provides");
    // Only a view's overlay answers for what is inside it. In no view (a wrapper that is a UI element or a library's element,
    // or nothing), it has nothing above it to provide for it, and is held to the boundaries.
    const unmet = "OtherPaneViewModel (its view model) is provided nowhere on the path, and is not one of the app's boundaries";
    const card = `
import { UIElement, html } from "@earkeep/framework";
export class Card extends UIElement<{ label?: string }> { render() { return html\`<slot></slot>\`; } }`;
    const placed = (body: string) => ({
      ...second("@container<[], [OtherPaneViewModel]>()"),
      "src/card.ts": card,
      "index.html": `<!doctype html><html><body>${body}</body></html>`,
    });
    for (const body of [
      "<x-app></x-app><x-other-pane></x-other-pane>",
      "<x-app></x-app><sl-card><x-other-pane></x-other-pane></sl-card>",
      "<x-app></x-app><x-card><x-other-pane></x-other-pane></x-card>",
    ])
      expect(await fails(placed(body), options), body).toContain(unmet);
    // Inside a view it is that view's child, as one in its template is: the view must provide it or list it in Needs.
    const inside = await fails(placed("<x-app><x-other-pane></x-other-pane></x-app>"), options);
    expect(inside).not.toContain(unmet);
    expect(inside).toContain("AppView");
    expect(inside).toContain("missing: OtherPaneViewModel (its view model < x-other-pane)");
    // Through a UI element and a view in a view, it is still the nearest view that answers.
    expect(await fails(placed("<x-app><x-card><x-other-pane></x-other-pane></x-card></x-app>"), options)).toContain(
      "missing: OtherPaneViewModel (its view model < x-other-pane)",
    );
    // A view nested in itself adds nothing.
    expect(await fails(placed("<x-app><x-app></x-app></x-app>"), options)).not.toContain("missing: OtherPane");
  });

  it("loads every element index.html names, not only the root, and none named in a comment or a script (BLD-1)", async () => {
    const header = `
import { UIElement, html } from "@earkeep/framework";
export class SiteHeader extends UIElement<{ label?: string }> { render() { return html\`<b></b>\`; } }`;
    const note = `
import { UIElement, html } from "@earkeep/framework";
export class NoteBox extends UIElement<{ label?: string }> { render() { return html\`<i></i>\`; } }`;
    const page = {
      "index.html": `<!doctype html><html><body><!-- <x-note-box></x-note-box> --><x-site-header></x-site-header><x-app></x-app><x-app></x-app><script>"<x-note-box>"</script></body></html>`,
      "src/site_header.ts": header,
      "src/note_box.ts": note,
    };
    // The entry wakes, as it does the root, each element the page names once: the root (its first view), then the others.
    const { code } = await buildProject(page, options);
    expect(code).toMatch(/\[\s*"x-app",\s*"x-site-header"\s*\]\.forEach\(wakeRoot\)/);
    // The registry (no server rendering) imports them all too, and neither the commented nor the scripted one.
    const plain = await buildProject(page, { ...options, serverRender: false });
    expect(plain.code).toContain("SiteHeader");
    expect(plain.code).toContain("AppView");
    expect(plain.code).not.toContain("NoteBox");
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
    const { code } = await buildProject(
      {
        "src/pill.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Pill extends UIElement<{ label: string }> {
  render({ label }: { label: string }) { return html\`<i>\${label}</i>\`; }
}`,
        "src/probe.ts": `import manifest from "virtual:earkeep/manifest"; console.log(JSON.stringify(manifest));`,
        "index.html": `<!doctype html><html><body><x-app></x-app><script type="module" src="/src/probe.ts"></script></body></html>`,
      },
      { ...options, serverRender: false },
    );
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
