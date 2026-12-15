/** The plugin's side of the overlay design: what it writes for `@container<Provides, Needs>()`, and the build errors
 * when a declaration does not match what the views need. */
import { describe, it, expect, afterAll } from "vitest";
import { buildProject, fails, appView } from "./overlays_support.ts";
import { cleanup } from "./helpers.ts";

afterAll(cleanup);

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

describe("a service exported by two services files", () => {
  it("is refused when they do not nest (DI-6)", async () => {
    const message = await fails({
      "src/app_view.ts": appView(`@container<[typeof import("./app.services.ts"), RowViewModelImpl], [Backend]>()`),
      "src/other.services.ts": `import type { Clock } from "./types";\nexport { AppViewModelImpl } from "./models";\nexport const other = (): Clock => ({ now: () => 2 });`,
    });
    expect(message).toContain("is in two services files that are not nested");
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
