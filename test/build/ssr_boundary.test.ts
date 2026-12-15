/** The server renderer (src/ssr) and the client half of the framework do not reach each other (docs/ssr.html#SSR-21). */
import { describe, it, expect, afterAll } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { build } from "vite";
import { cleanup, framework, viteConfig, writeProject } from "./helpers.ts";

afterAll(cleanup);

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );

/** What a source file imports: static and dynamic specifiers. */
const importsOf = (file: string): string[] =>
  [...readFileSync(file, "utf8").matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)].map((m) => m[1]);

const ssr = join(framework, "ssr");
const protocol = join(framework, "server_protocol.ts");
const sources = files(framework);

describe("the import rule (SSR-22)", () => {
  it("keeps the renderer's files in src/ssr and finds imports in them", () => {
    expect(files(ssr).length).toBeGreaterThan(5);
    expect(importsOf(join(ssr, "render.ts"))).toContain("../server_protocol.ts");
  });

  it("lets no module outside src/ssr import it, by path or by package name", () => {
    const offenders = sources
      .filter((file) => !file.startsWith(ssr + "/"))
      .flatMap((file) =>
        importsOf(file)
          .filter(
            (spec) =>
              /^@earkeep\/framework\/ssr(\/|$)/.test(spec) || (spec.startsWith(".") && resolve(dirname(file), spec).startsWith(ssr + "/")),
          )
          .map((spec) => `${relative(framework, file)} imports ${spec}`),
      );
    expect(offenders).toEqual([]);
  });

  it("lets src/ssr reach the rest of the framework only through server_protocol.ts", () => {
    const offenders = files(ssr).flatMap((file) =>
      importsOf(file)
        .filter(
          (spec) => spec.startsWith("@earkeep/framework") || (spec.startsWith(".") && !resolve(dirname(file), spec).startsWith(ssr + "/")),
        )
        .filter((spec) => spec.startsWith("@earkeep/framework") || resolve(dirname(file), spec) !== protocol)
        .map((spec) => `${relative(framework, file)} imports ${spec}`),
    );
    expect(offenders).toEqual([]);
  });
});

const app = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/hello_app.ts": `
    import { container, ViewElement, html } from "@earkeep/framework";
    import type { HelloAppViewModel as Impl } from "./hello_app_view_model";
    export interface HelloAppViewModel { readonly text: string }
    @container<[typeof Impl], []>()
    export class HelloApp extends ViewElement<HelloAppViewModel> {
      render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
    }`,
  "src/hello_app_view_model.ts": `
    import type { HelloAppViewModel as ViewModel } from "./hello_app";
    export class HelloAppViewModel implements ViewModel { text = "hello"; }`,
};

const bundle = async (files: Record<string, string>) => {
  const root = writeProject({ ...app, ...files });
  const result = await build({ ...viteConfig(root, { gallery: false }), build: { write: false } });
  return (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
};

describe("the client bundle (SSR-21)", () => {
  it("holds none of the server renderer", async () => {
    const output = await bundle({});
    const modules = output.flatMap((o) => (o.type === "chunk" ? Object.keys(o.modules) : []));
    expect(modules.some((id) => id.includes("hello_app"))).toBe(true);
    expect(modules.filter((id) => id.startsWith(ssr + "/"))).toEqual([]);
    expect(output.map((o) => (o.type === "chunk" ? o.code : "")).join("\n")).not.toContain("AsyncLocalStorage");
  });

  it("fails to build when client code imports the renderer", async () => {
    await expect(
      bundle({
        "src/main.ts": `import { createRenderer } from "@earkeep/framework/ssr/index"; import "./hello_app"; console.log(createRenderer);`,
        "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app><script type="module" src="/src/main.ts"></script></body></html>`,
      }),
    ).rejects.toThrow(/server renderer is in a browser bundle \(.*ssr\/index\.ts/);
  });

  it("lets the server's own build hold the renderer", async () => {
    const root = writeProject({
      ...app,
      "src/server.ts": `import { createRenderer } from "@earkeep/framework/ssr/index"; export default createRenderer;`,
    });
    const result = await build({
      ...viteConfig(root, { gallery: false }),
      ssr: { noExternal: true },
      build: { write: false, ssr: "src/server.ts", rollupOptions: { external: [/^node:/] } },
    });
    const output = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    expect(output.map((o) => (o.type === "chunk" ? o.code : "")).join("\n")).toContain("AsyncLocalStorage");
  });
});
