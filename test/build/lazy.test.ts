import { describe, it, expect, afterAll } from "vitest";
import { build } from "vite";
import { chrome, cleanup, closeChrome, startDev, viteConfig, writeProject } from "./helpers.ts";

// An app whose details panel shows only when opened: with lazy elements, the panel, its ViewModel and the
// model that ViewModel needs load when a template first holds the panel.
const files = {
  "index.html": `<!doctype html><html><body><x-shop-app></x-shop-app><script type="module" src="/src/main.ts"></script></body></html>`,
  "src/main.ts": `export {};`,
  "src/ShopApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import { container } from "@earkeep/framework";
import type { ShopAppViewModel as Impl } from "./ShopAppViewModel";
export interface ShopAppViewModel { readonly open: boolean; toggle(): void }
@container<[typeof Impl], []>()
export class ShopApp extends ViewElement<ShopAppViewModel> {
  render(vm: ShopAppViewModel) {
    return html\`<button @click=\${() => vm.toggle()}>details</button>
      <x-price-badge amount="3"></x-price-badge>
      \${vm.open ? html\`<x-details-panel></x-details-panel>\` : null}\`;
  }
}`,
  "src/ShopAppViewModel.ts": `
import type { ShopAppViewModel as ViewModel } from "./ShopApp";
export class ShopAppViewModel implements ViewModel {
  open = false;
  toggle() { this.open = !this.open; }
}`,
  "src/ui/PriceBadge.ts": `
import { UIElement, html } from "@earkeep/framework";
export class PriceBadge extends UIElement<{ amount: string }> {
  render({ amount }: { amount: string }) { return html\`<span class="price">\${amount} EUR</span>\`; }
}`,
  "src/details/DetailsPanel.ts": `
import { ViewElement, container, html } from "@earkeep/framework";
import type { DetailsPanelViewModel as Impl } from "./DetailsPanelViewModel";
import type { Catalog } from "./Catalog";
export interface DetailsPanelViewModel { readonly text: string }
@container<[typeof Impl, typeof Catalog], []>()
export class DetailsPanel extends ViewElement<DetailsPanelViewModel> {
  render(vm: DetailsPanelViewModel) { return html\`<p class="details">\${vm.text}</p>\`; }
}`,
  "src/details/DetailsPanelViewModel.ts": `
import type { DetailsPanelViewModel as ViewModel } from "./DetailsPanel";
import type { Catalog } from "./Catalog";
export class DetailsPanelViewModel implements ViewModel {
  constructor(private catalog: Catalog) {}
  get text() { return this.catalog.describe(); }
}`,
  "src/details/Catalog.ts": `
export class Catalog {
  describe() { return "LAZY-DETAILS-TEXT"; }
}`,
};

afterAll(async () => {
  await closeChrome();
  cleanup();
});

describe("lazy elements", () => {
  it("put an element shown later, its ViewModel and their models in a chunk of their own", async () => {
    const root = writeProject(files);
    const result = await build({
      ...viteConfig(root, { lazyElements: true, serverRender: false }),
      mode: "production",
      build: { write: false, minify: false },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    const chunks = outputs.filter((o) => o.type === "chunk");
    const entry = chunks.find((c) => c.isEntry)!;
    expect(entry.code).toContain("x-shop-app");
    expect(entry.code).not.toContain("LAZY-DETAILS-TEXT");
    expect(entry.code).not.toContain("EUR");
    // The panel's own services (its ViewModel and the model it needs) travel with the panel, not with the entry.
    expect(chunks.some((c) => c.code.includes("LAZY-DETAILS-TEXT"))).toBe(true);
    const panel = chunks.find((c) => c.code.includes("x-details-panel") && !c.isEntry);
    expect(panel).toBeDefined();
  });

  it("render them once their module has loaded, with their ViewModels built by the container (SSR-15)", async () => {
    const root = writeProject(files);
    const server = await startDev(root, { lazyElements: true });
    try {
      const page = await (await chrome()).newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(server.url);
      await page.waitForSelector("x-shop-app button");
      await page.waitForSelector("x-price-badge .price");
      expect(await page.textContent("x-price-badge")).toBe("3 EUR");
      expect(await page.$("x-details-panel")).toBeNull();
      await page.click("x-shop-app button");
      await page.waitForSelector("x-details-panel .details");
      expect(await page.textContent("x-details-panel")).toBe("LAZY-DETAILS-TEXT");
      expect(errors).toEqual([]);
      await page.close();
    } finally {
      await server.close();
    }
  });
});
