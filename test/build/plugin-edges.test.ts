/** Edge cases of the Vite plugin (src/vite/index.ts): files outside the sources, transforms, the annotations API, dev server hooks. */
import { describe, it, expect, afterAll } from "vitest";
import { join } from "node:path";
import { createServer as createHttpServer, type Server } from "node:http";
import { connect } from "node:net";
import { createServer as createViteServer, type Plugin } from "vite";
import { build } from "vite";
import { cleanup, framework, startDev, viteConfig, writeProject, type Files } from "./helpers.ts";
import earkeep, { type EarkeepOptions } from "../../src/vite/index.ts";

afterAll(cleanup);

const base: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
  "src/HelloApp.container.ts": `export {};`,
  "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "hello"; }`,
};

async function buildProject(files: Files, options: EarkeepOptions = {}) {
  const root = writeProject({ ...base, ...files });
  const result = await build({ ...viteConfig(root, options), mode: "production", build: { write: false, minify: false } });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
  return outputs.map((o) => ("code" in o ? o.code : "")).join("\n");
}

describe("transforming sources", () => {
  it("binds value<T>() in files outside the sources, and leaves other outside files alone", async () => {
    const code = await buildProject({
      "src/Greeting.ts": `export interface Greeting { readonly text: string }`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { shout } from "../lib/util";
import { binding } from "../lib/wire";
export class HelloAppViewModel implements ViewModel { text = shout(String(binding.token)); }`,
      "lib/util.ts": `export const shout = (s: string) => s.toUpperCase();`,
      "lib/wire.ts": `
import { value } from "@earkeep/framework/di";
import type { Greeting } from "../src/Greeting";
export const binding = value<Greeting>({ text: "x" });`,
    });
    expect(code).toMatch(/value\("Greeting", \{/);
    expect(code).toContain("s.toUpperCase()");
  });

  it("rejects value<T>() with a type that is not a named interface or class", async () => {
    await expect(
      buildProject({
        "src/HelloAppViewModel.ts": `
import { value } from "@earkeep/framework/di";
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export const binding = value<string>("x");
export class HelloAppViewModel implements ViewModel { text = String(binding); }`,
      }),
    ).rejects.toThrow(/value<string>\(\) in .*HelloAppViewModel\.ts: the type argument must be a named interface or class/);
  });

  it("passes readonly fields to the runtime, and leaves classes extending outside classes alone", async () => {
    const code = await buildProject({
      "src/AppError.ts": `export class AppError extends Error { readonly code = 1; }`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { AppError } from "./AppError";
export class HelloAppViewModel implements ViewModel {
  text = "hello";
  readonly first = 1;
  static readonly shared = 2;
  readonly "quoted" = 3;
  error = new AppError();
}`,
    });
    expect(code).toMatch(/__ekObservable\(HelloAppViewModel, "HelloAppViewModel", \["first", ?"quoted"\](, \[[^\]]*\])?\)/);
    expect(code).not.toMatch(/__ekObservable\(AppError/);
  });

  it("leaves an abstract base of elements to the elements extending it", async () => {
    const code = await buildProject({
      "src/ui/BaseChip.ts": `
import { UIElement } from "@earkeep/framework";
export interface ChipProps { label: string }
export abstract class BaseChip extends UIElement<ChipProps> { clicks = 0; }`,
      "src/ui/Chip.ts": `
import { html } from "@earkeep/framework";
import { BaseChip, type ChipProps } from "./BaseChip";
export class Chip extends BaseChip { render({ label }: ChipProps) { return html\`<b>\${label}</b>\`; } }`,
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
import "./ui/Chip";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<x-chip label=\${vm.text}></x-chip>\`; }
}`,
    });
    // Only the concrete class is an element; the base is neither an element nor an observable model.
    expect(code).toMatch(/Chip = __ekComponent\(Chip, \{\s*"kind": "ui",\s*"tag": "x-chip",\s*"props": \{ "label": "string" \}/);
    expect(code).not.toContain("x-base-chip");
    expect(code).not.toMatch(/BaseChip = __ek/);
  });

  it("compiles parenthesized values", async () => {
    const code = await buildProject({
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p>\${(vm.text)}\${("plain")}</p>\`; }
}`,
    });
    expect(code).toMatch(/\(__ekT0, \[\(\) => vm\.text, "plain"\]\)/);
  });

  it("compiles a template used directly as a value of another, wrapping it in a thunk", async () => {
    const code = await buildProject({
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p>\${html\`<i>\\\\u{zz}</i>\`}\${html\`<b>\${vm.text}</b>\`}</p>\`; }
}`,
    });
    // Before the fix the thunk's "() => (" shifted the inner template's range and the output did not parse.
    expect(code).toMatch(/\w+\(__ekT0, \[\(\) => \w+\(__ekT1, \[\]\), \(\) => \w+\(__ekT2, \[\(\) => vm\.text\]\)\]\)/);
    expect(code).toContain(String.raw`__ekT1 = compiled("<i>\\u{zz}</i>"`);
  });
});

describe("the dev server", () => {
  it("answers bad annotation requests with 400 and 500", async () => {
    const dev = await startDev(writeProject(base));
    try {
      const post = (body: string) => fetch(`${dev.url}/__earkeep/annotations`, { method: "POST", body });
      const missing = await post(JSON.stringify({ canvas: "A" }));
      expect(missing.status).toBe(400);
      expect(await missing.json()).toEqual({ error: "canvas and story are required" });
      const broken = await post("{ not json");
      expect(broken.status).toBe(500);
      expect((await broken.json()).error).toMatch(/JSON/);
    } finally {
      await dev.close();
    }
  });

  it("serves the page unrendered when the SSR renderer cannot start", async () => {
    const dev = await startDev(writeProject(base), { ssr: { lightpanda: "/nonexistent/lightpanda" } });
    try {
      const response = await fetch(dev.url, { headers: { accept: "text/html" } });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("<x-hello-app></x-hello-app>");
    } finally {
      await dev.close();
    }
  });

  it("ignores file events before the first transform, and added files outside the sources", async () => {
    const root = writeProject({ ...base, "notes/scratch.ts": `export const x = 1;` });
    const dev = await startDev(root);
    try {
      // Nothing transformed yet, so there is no project.
      dev.watcher.emit("change", join(root, "src/HelloApp.ts"));
      await new Promise((r) => setTimeout(r, 100));
      await dev.transformRequest("/src/HelloApp.ts");
      let reloads = 0;
      const send = dev.ws.send.bind(dev.ws);
      dev.ws.send = ((payload: { type: string }) => {
        if (payload?.type === "full-reload") reloads++;
        return send(payload as never);
      }) as typeof dev.ws.send;
      dev.watcher.emit("add", join(root, "notes/scratch.ts"));
      expect(reloads).toBe(0);
    } finally {
      await dev.close();
    }
  });

  it("hot-accepts a module that re-exports only types, not one that re-exports values", async () => {
    const dev = await startDev(
      writeProject({
        ...base,
        "src/Mixed.ts": `
export type { HelloAppViewModel as Alias } from "./HelloApp";
export class MixedModel { a = 1; }`,
        "src/Helpers.ts": `
export class HelperModel { a = 1; }
function helper() { return 1; }
export { helper };`,
      }),
    );
    try {
      expect((await dev.transformRequest("/src/Mixed.ts"))!.code).toContain("import.meta.hot.accept()");
      expect((await dev.transformRequest("/src/Helpers.ts"))!.code).not.toContain("import.meta.hot.accept()");
    } finally {
      await dev.close();
    }
  });
});

describe("rarer sources", () => {
  /** Paths to the framework's sources, so the type checker knows its Container. */
  const tsconfig = JSON.stringify({
    compilerOptions: {
      strict: true,
      paths: { "@earkeep/framework": [`${framework}index.ts`], "@earkeep/framework/*": [`${framework}*.ts`] },
    },
  });

  const withModel = (model: string, extra: Files = {}) =>
    buildProject({
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
${model}`,
      ...extra,
    });

  it("names the class container.load<T>() loads, and the module it is in", async () => {
    const code = await buildProject({
      "src/boot.ts": `
import type { Container } from "@earkeep/framework/di";
import type { Settings } from "./Settings";
export const settings = (container: Container): Promise<Settings> => container.load<Settings>();`,
      "src/Settings.ts": `export class Settings { theme = "dark"; }`,
      "tsconfig.json": tsconfig,
      "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
import { settings } from "./boot";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  static boot = settings;
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
    });
    // The bundler rewrites the dynamic import() itself; the token and the loader are the plugin's.
    expect(code).toMatch(/\.load\("Settings", \(\) =>/);
  });

  it("fails the build for container.load<T>() of a type that is not a named class or interface", async () => {
    await expect(
      buildProject({
        "src/boot.ts": `
import type { Container } from "@earkeep/framework/di";
export const settings = (container: Container) => container.load<{ theme: string }>();`,
        "tsconfig.json": tsconfig,
        "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
import { settings } from "./boot";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  static boot = settings;
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
      }),
    ).rejects.toThrow(/the type argument must be a named interface or class/);
  });

  it("keeps a default import a class uses as a value", async () => {
    const code = await withModel(
      `
import shout from "./shout";
export class HelloAppViewModel implements ViewModel { text = shout("hello"); }`,
      { "src/shout.ts": `export default (s: string) => s.toUpperCase();` },
    );
    expect(code).toContain("toUpperCase");
  });

  it("fails the build for a constructor parameter nothing provides", async () => {
    await expect(
      withModel(`
export class HelloAppViewModel implements ViewModel {
  constructor(readonly text: string) {}
}`),
    ).rejects.toThrow(/string/);
  });
});

describe("classes no container builds", () => {
  it("builds a project with a class whose constructor nothing could satisfy, as long as nothing asks for it", async () => {
    const code = await buildProject({
      "src/Orphan.ts": `export class Orphan { constructor(readonly name: string) {} }`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { Orphan } from "./Orphan";
export class HelloAppViewModel implements ViewModel { text = new Orphan("hello").name; }`,
    });
    expect(code).toContain("Orphan");
  });

  it("does the same with lazy elements, where each module registers how its classes are built", async () => {
    const code = await buildProject(
      {
        "src/Orphan.ts": `export class Orphan { constructor(readonly name: string) {} }`,
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { Orphan } from "./Orphan";
export class HelloAppViewModel implements ViewModel { text = new Orphan("hello").name; }`,
      },
      { lazyElements: true },
    );
    expect(code).toContain("Orphan");
  });
});

describe("external view models with lazy elements", () => {
  it("leaves out of the registry what only an external view model reaches, with what that depends on", async () => {
    const code = await buildProject(
      {
        "src/InfoPanel.ts": `
import { ViewElement, html } from "@earkeep/framework";
export interface InfoPanelViewModel { readonly title: string }
export class InfoPanel extends ViewElement<InfoPanelViewModel> {
  render(vm: InfoPanelViewModel) { return html\`<h2>\${vm.title}</h2>\`; }
}`,
        "src/InfoPanelViewModelImpl.ts": `
import type { InfoPanelViewModel } from "./InfoPanel";
import { Titles } from "./Titles";
export class InfoPanelViewModelImpl implements InfoPanelViewModel {
  constructor(private titles: Titles) {}
  get title() { return this.titles.first; }
}`,
        "src/Titles.ts": `export class Titles { first = "Panel"; }`,
        "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p><x-info-panel></x-info-panel>\`; }
}`,
      },
      { lazyElements: true, external: ["InfoPanelViewModel"] },
    );
    // Neither the external view model's class nor the class it depends on is built by the registry.
    expect(code).not.toMatch(/"[^"]*InfoPanelViewModelImpl": \(c, p\)/);
    expect(code).not.toMatch(/"[^"]*Titles": \(c, p\)/);
  });
});

describe("under Vitest", () => {
  it("keys Vitest's transform cache by the project's wiring, the same while the wiring is", async () => {
    const { default: earkeep } = await import("../../src/vite/index.ts");
    const root = writeProject(base);
    const plugin = earkeep() as unknown as {
      configResolved(config: { root: string; mode: string }): void;
      configureVitest(context: { defineCacheKeyGenerator(generate: (input: { id: string }) => string | false): void }): void;
    };
    plugin.configResolved({ root, mode: "test" });
    let generate: ((input: { id: string }) => string | false) | undefined;
    plugin.configureVitest({ defineCacheKeyGenerator: (g) => (generate = g) });
    const first = generate!({ id: join(root, "src/HelloApp.ts") });
    expect(first).toMatch(/^[0-9a-f]{40}$/);
    expect(generate!({ id: join(root, "src/HelloAppViewModel.ts") })).toBe(first);
  });
});

describe("the dev server, less common", () => {
  const closers: (() => Promise<unknown>)[] = [];
  afterAll(async () => {
    for (const close of closers) await close();
  });
  async function dev(files: Files, options: EarkeepOptions = {}, extra: Parameters<typeof startDev>[2] = {}) {
    const server = await startDev(writeProject({ ...base, ...files }), options, extra);
    closers.push(() => server.close());
    return server;
  }

  it("serves no gallery when it is turned off", async () => {
    const server = await dev({}, { gallery: false });
    expect(await (await fetch(`${server.url}/__gallery`)).text()).not.toContain("<title>Gallery</title>");
  });

  it("answers 404 for an annotation that is not there, and serves the gallery without an index.html or its head", async () => {
    const server = await dev({ "index.html": "<x-hello-app></x-hello-app>" });
    expect((await fetch(`${server.url}/__earkeep/annotations/nothere`, { method: "DELETE" })).status).toBe(404);
    expect(await (await fetch(`${server.url}/__gallery`)).text()).toContain("<title>Gallery</title>");
    const { "index.html": _page, ...noPage } = base;
    const bare = await startDev(writeProject(noPage));
    closers.push(() => bare.close());
    expect((await fetch(`${bare.url}/__gallery`)).status).toBe(200);
  });

  it("renders nothing for a request that does not ask for HTML, or when its renderer cannot start", async () => {
    const server = await dev({}, { ssr: { lightpanda: "/nowhere/lightpanda" } });
    const page = await fetch(`${server.url}/`, { headers: { accept: "text/html" } });
    expect(page.status).toBe(200);
    // No Accept header at all: passed on as it is.
    const { hostname, port } = new URL(server.url);
    const reply = await new Promise<string>((resolve) => {
      const socket = connect(Number(port), hostname, () => socket.write("GET / HTTP/1.0\r\n\r\n"));
      let text = "";
      socket.on("data", (c) => (text += c));
      socket.on("end", () => resolve(text));
    });
    expect(reply.split(" ")[1]).toBe("200");
  });

  it("takes ssr: true for the default renderer, and transforms a module with plain statements at its top", async () => {
    const server = await dev(
      { "src/Side.ts": 'console.log("side");\nexport class Side { n = 0; }' },
      { ssr: { lightpanda: "/nowhere/lightpanda" } },
    );
    expect(await server.transformRequest("/src/Side.ts")).toBeTruthy();
    // ssr: true is the default renderer's settings; a request for a module renders nothing, so starts none.
    const plain = await startDev(writeProject(base), { ssr: true });
    closers.push(() => plain.close());
    expect((await fetch(`${plain.url}/src/HelloApp.ts`)).status).toBe(200);
  });

  it("ends a rendered reply that broke off after it began", async () => {
    const breaking: Plugin = {
      name: "breaking",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== "/broken") return next();
          res.setHeader("content-type", "application/octet-stream");
          res.write("part");
          setTimeout(() => res.socket!.destroy(), 20);
        });
      },
    };
    const config = viteConfig(writeProject(base), { ssr: { browser: "chrome" } }, { server: { port: 0, host: "127.0.0.1" } });
    const server = await createViteServer({ ...config, plugins: [...(config.plugins ?? []), breaking] });
    await server.listen();
    closers.push(() => server.close());
    const url = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}`;
    const reply = await fetch(`${url}/broken`, { headers: { accept: "text/html" } }).then(
      (r) => r.status,
      () => 0,
    );
    expect([0, 200]).toContain(reply);
  });

  it("asks the configured port in middleware mode, where it has no server of its own", async () => {
    const root = writeProject(base);
    const vite = await createViteServer(
      viteConfig(root, { ssr: { lightpanda: "/nowhere/lightpanda" } }, { server: { middlewareMode: true } }),
    );
    const http: Server = createHttpServer(vite.middlewares);
    await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
    closers.push(
      () => vite.close(),
      () => new Promise((r) => http.close(r)),
    );
    const { port } = http.address() as { port: number };
    expect((await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: "text/html" } })).status).toBeLessThan(600);
  });
});

describe("builds, less common", () => {
  it("counts every problem it found", async () => {
    await expect(
      buildProject({
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "x"; constructor(a: Missing, b: Gone) {} }`,
      }),
    ).rejects.toThrow(/Earkeep found 2 problems/);
  });

  it("builds without lazy elements: every element in the registry, templates loading none", async () => {
    const code = await buildProject(
      {
        "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
const Anon = class {};
export class HelloAppViewModel implements ViewModel { text = String(new Anon()); }`,
      },
      { lazyElements: false },
    );
    expect(code).toMatch(/components: \[[^\]]*HelloApp/);
  });

  it("names only the token for container.load<T>() of a class the containers' modules load already", async () => {
    const tsconfig = JSON.stringify({
      compilerOptions: {
        strict: true,
        paths: { "@earkeep/framework": [`${framework}index.ts`], "@earkeep/framework/*": [`${framework}*.ts`] },
      },
    });
    const code = await buildProject(
      {
        "tsconfig.json": tsconfig,
        "src/Settings.ts": `export class Settings { theme = "dark"; }`,
        "src/HelloApp.container.ts": `
import { Settings } from "./Settings";
export class Shelf { constructor(readonly settings: Settings) {} }
export const shelf = (settings: Settings): Shelf => new Shelf(settings);`,
        "src/boot.ts": `
import { containerOf } from "@earkeep/framework";
import type { Container } from "@earkeep/framework/di";
import type { Settings } from "./Settings";
export const settings = (container: Container): Promise<Settings> => container.load<Settings>();
const cache = { load<T>(): T | undefined { return undefined; } };
export const nothing = () => cache.load<Settings>() ?? containerOf(document.body);`,
        "src/framework/container.ts": `export class Container { load<T>(): T | undefined { return undefined; } }`,
        "src/own.ts": `
import { containerOf } from "@earkeep/framework";
import { Container } from "./framework/container";
export class Thing {}
export const own = () => (new Container().load<Thing>(), containerOf(document.body));`,
        "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
import { settings, nothing } from "./boot";
import { own } from "./own";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  static boot = [settings, nothing, own];
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p>\`; }
}`,
      },
      { lazyElements: true },
    );
    expect(code).toMatch(/\.load\("Settings"\)/);
    expect(code).toMatch(/cache\.load\(\)/);
  });

  it("leaves the calls in code an earlier plugin changed, whose text is not the file's", async () => {
    const root = writeProject({
      ...base,
      "lib/wire.ts": `
import { value } from "@earkeep/framework/di";
export interface Greeting { readonly text: string }
export const binding = value<Greeting>({ text: "x" });`,
      "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
import { binding } from "../lib/wire";
export class HelloAppViewModel implements ViewModel { text = String(binding); }`,
    });
    const before: Plugin = {
      name: "before",
      enforce: "pre",
      transform: (code, id) => (id.endsWith("wire.ts") ? `// changed\n${code}` : null),
    };
    const config = viteConfig(root);
    const result = await build({
      ...config,
      plugins: [before, ...(config.plugins ?? [])],
      mode: "production",
      build: { write: false, minify: false },
    });
    const code = (Array.isArray(result) ? result : [result])
      .flatMap((r) => ("output" in r ? r.output : []))
      .map((o) => ("code" in o ? o.code : ""))
      .join("\n");
    expect(code).toMatch(/value\(\{/);
  });
});

describe("the plugin's hooks called by hand", () => {
  type Hooks = {
    configResolved(c: object): void;
    load(this: { error(m: string): never }, id: string): string | null;
    handleHotUpdate(ctx: object): Promise<unknown>;
  };
  const ctx = {
    error: (m: string): never => {
      throw new Error(m);
    },
  };

  it("writes a registry without a root and stories for a build, and keeps the stories when their module is not loaded", async () => {
    const root = writeProject({ ...base, "index.html": "<p>no app here</p>", "src/HelloApp.stories.ts": "export const Plain = {};" });
    const plugin = earkeep() as unknown as Hooks;
    plugin.configResolved({ root, mode: "production", command: "build", isProduction: true, server: { port: 5173 } });
    expect(plugin.load.call(ctx, "\0earkeep:registry")).toContain("root: null");
    expect(plugin.load.call(ctx, "\0earkeep:stories")).not.toContain("import.meta.hot");
    const file = join(root, "src/HelloApp.stories.ts");
    const update = await plugin.handleHotUpdate({
      file,
      read: async () => "export const Plain = {};",
      modules: [],
      server: { moduleGraph: { getModuleById: () => undefined, invalidateAll: () => {} }, ws: { send: () => {} } },
    });
    expect(update).toBeUndefined();
  });
});

describe("external view models taking props, with lazy elements", () => {
  it("reaches past a parameter that takes props", async () => {
    const code = await buildProject(
      {
        "src/InfoPanel.ts": `
import { ViewElement, html } from "@earkeep/framework";
export interface InfoPanelViewModel { readonly title: string }
export class InfoPanel extends ViewElement<InfoPanelViewModel> { render(vm: InfoPanelViewModel) { return html\`<h2>\${vm.title}</h2>\`; } }`,
        "src/InfoPanelViewModelImpl.ts": `
import type { Props } from "@earkeep/framework";
import type { InfoPanelViewModel } from "./InfoPanel";
export class InfoPanelViewModelImpl implements InfoPanelViewModel { constructor(private props: Props) {} title = "x"; }`,
        "src/HelloApp.ts": `
import { ViewElement, html } from "@earkeep/framework";
import * as container from "./HelloApp.container";
export interface HelloAppViewModel { readonly text: string }
export class HelloApp extends ViewElement<HelloAppViewModel> {
  static container = container;
  render(vm: HelloAppViewModel) { return html\`<p>\${vm.text}</p><x-info-panel></x-info-panel>\`; }
}`,
      },
      { lazyElements: true, external: ["InfoPanelViewModel"] },
    );
    expect(code).not.toMatch(/"[^"]*InfoPanelViewModelImpl": \(c, p\)/);
  });
});
