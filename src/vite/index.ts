import ts from "typescript";
import { dirname, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Plugin, ResolvedConfig } from "vite";
import { scan, ScanError } from "../scan.ts";
import { planMarkup } from "./plan.ts";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { AnnotationStore, type AnnotationInput } from "./annotations.ts";
import { filePath } from "./paths.ts";
import { Project, type Analysis, type ClassInfo, type DepSpec } from "./analyze.ts";
import {
  declarationsFile,
  eraseContainerImport,
  eraseDecorator,
  fnMarkers,
  manifestModule,
  overlayModules,
  registration,
  report,
} from "./overlays.ts";

export interface EarkeepOptions {
  /** Source files to scan, default "src/**\/*.ts". */
  include?: string;
  /** Stories glob, default "src/**\/*.stories.ts". */
  stories?: string;
  /** Prepended to every tag, default "x". */
  tagPrefix?: string;
  /** Whether the app is ever rendered on the server (\`earkeep prerender\`, the server renderer),
   * default true. With false the build leaves out hydration, state handover and the pending-task
   * events, and \`isServerRender()\` is always false. */
  serverRender?: boolean;
  /** Load each element's module when a template first holds it, instead of every element up front, so the
   * app's chunks follow what it shows. An element renders empty until its module has loaded. Default true. */
  lazyElements?: boolean;
  /** Prepare \`html\` templates at build time instead of in the browser, default true. */
  compileTemplates?: boolean;
  /** View-model interfaces that an ancestor provides as the page runs (an
   * override, or a bridge to code outside the framework), so a build does not
   * need an implementation of its own. Named as the interface is, as its
   * full token, or by a prefix of tokens ending in "*" ("packages/*"). */
  external?: string[];
  /** Tokens the app's entry supplies to its root view, which the root's Needs may list and nothing on the path
   * provides: named as the interface is, as its full token, or by a prefix of tokens ending in "*". */
  boundaries?: string[];
  /** Where to write the generated declarations that type `mount()` and `story()` against each view's declared
   * Needs (a `.d.ts` the project's tsconfig includes), relative to the root. Not written when unset. */
  declarations?: string;
  gallery?:
    | false
    | {
        route?: string;
        picks?: Record<string, string[]>;
        annotations?: string;
      };
}

const REGISTRY = "virtual:earkeep/registry";
const STORIES = "virtual:earkeep/stories";
const REGISTRY_URL = "/@earkeep/registry";
const RESOLVED_REGISTRY = "\0earkeep:registry";
const RESOLVED_STORIES = "\0earkeep:stories";
const GALLERY = "virtual:earkeep/gallery";
/** Every element and every class the containers build, loaded at once: for tests and the gallery, which mount
 * elements by tag. */
const ELEMENTS = "virtual:earkeep/elements";
/** Every service and view as data, for tests and stories to work out what a view reaches. */
const MANIFEST = "virtual:earkeep/manifest";
const RESOLVED_MANIFEST = "\0earkeep:manifest";
const RESOLVED_ELEMENTS = "\0earkeep:elements";
const RESOLVED_GALLERY = "\0earkeep:gallery";
const ANNOTATIONS_API = "/__earkeep/annotations";
const INTERNAL = "@earkeep/framework/internal";
const FRAMEWORK_SRC = filePath(fileURLToPath(new URL("..", import.meta.url)));

export default function earkeep(options: EarkeepOptions = {}): Plugin {
  let config: ResolvedConfig;
  let project: Project | null = null;
  /** For deciding between a hot update and a full reload. */
  const shapes = new Map<string, string>();
  let signature: string | null = null;
  const gallery =
    options.gallery === false
      ? null
      : {
          route: options.gallery?.route ?? "/__gallery",
          picks: options.gallery?.picks ?? { theme: ["light", "dark"] },
          annotations: options.gallery?.annotations ?? ".earkeep",
        };
  let store: AnnotationStore | null = null;
  const serverRender = options.serverRender ?? true;
  /** The generated declarations, written when they change. */
  const writeDeclarations = () => {
    if (!options.declarations) return;
    const path = filePath(config.root, options.declarations);
    const text = declarationsFile(get().analysis(), path);
    if (existsSync(path) && readFileSync(path, "utf8") === text) return;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  const get = () =>
    (project ??= new Project(config.root, {
      include: options.include ?? "src/**/*.ts",
      stories: options.stories ?? "src/**/*.stories.ts",
      tagPrefix: options.tagPrefix ?? "x",
      mode: config.mode,
      external: options.external,
      boundaries: options.boundaries,
    }));

  return {
    name: "earkeep",
    enforce: "pre",
    /** For the earkeep command, and for @earkeep/framework-ssr's plugin, which refuses an app built without server rendering. */
    api: { gallery, serverRender, report: () => report(get().analysis(), (f) => relative(config.root, f).split(sep).join("/")) },

    config(_, env) {
      return {
        // Read by the framework's sources; outside Vite every feature stays on.
        define: {
          "import.meta.env.EARKEEP_SERVER_RENDER": JSON.stringify(serverRender),
          "import.meta.env.EARKEEP_HOT": JSON.stringify(env.command === "serve"),
        },
        test: { setupFiles: [fileURLToPath(new URL("../testing-setup.ts", import.meta.url))] },
      } as Record<string, unknown>;
    },

    // Vitest caches transformed modules on disk by each file's own content,
    // but what this plugin writes into a file also depends on the rest of
    // the project: which classes the containers build, which a module loads.
    // The wiring's digest goes into every key, so a change elsewhere (a new
    // class, a provider) never brings back a module transformed before it.
    configureVitest({
      defineCacheKeyGenerator,
    }: {
      defineCacheKeyGenerator: (generate: (input: { id: string }) => string | false) => void;
    }) {
      let digest: { analysis: Analysis; value: string } | null = null;
      defineCacheKeyGenerator(() => {
        const a = get().analysis();
        if (digest?.analysis !== a)
          digest = {
            analysis: a,
            value: createHash("sha1")
              .update(wiringSignature(a, (f) => get().fileKey(f)))
              .digest("hex"),
          };
        return digest.value;
      });
    },

    configResolved(resolved) {
      config = resolved;
    },

    buildStart() {
      writeDeclarations();
    },

    configureServer(server) {
      // A source file added or removed: the registry, stories and containers are generated again.
      const sourcesChanged = (file: string) => {
        if (!project || !file.endsWith(".ts") || file.endsWith(".d.ts")) return;
        const was = project.includes(file);
        project.scan();
        if (!was && !project.includes(file)) return;
        // A new class can change what every module this plugin transformed registers or loads.
        server.moduleGraph.invalidateAll();
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", sourcesChanged);
      server.watcher.on("unlink", sourcesChanged);
      if (gallery) {
        store = new AnnotationStore(config.root, gallery.annotations);
        server.watcher.add(store.dir);
        const notify = (file: string) => {
          if (store?.contains(filePath(file))) server.ws.send({ type: "custom", event: "earkeep:annotations" });
        };
        server.watcher.on("add", notify);
        server.watcher.on("unlink", notify);
        server.watcher.on("change", notify);
        server.middlewares.use(async (req, res, next) => {
          // Connect hands every middleware a request with its URL.
          const url = new URL(req.url!, "http://localhost");
          try {
            if (url.pathname === gallery.route || url.pathname === `${gallery.route}/`) {
              const html = await server.transformIndexHtml(req.url!, galleryPage(config.root));
              res.setHeader("content-type", "text/html; charset=utf-8");
              res.end(html);
              return;
            }
            if (url.pathname === ANNOTATIONS_API && req.method === "GET") return json(res, 200, store!.list());
            if (url.pathname === ANNOTATIONS_API && req.method === "POST") {
              const input = JSON.parse(await body(req)) as AnnotationInput;
              if (typeof input?.canvas !== "string" || typeof input.story !== "string")
                return json(res, 400, { error: "canvas and story are required" });
              return json(res, 201, store!.add(input));
            }
            if (url.pathname.startsWith(`${ANNOTATIONS_API}/`) && req.method === "DELETE") {
              const removed = store!.remove(decodeURIComponent(url.pathname.slice(ANNOTATIONS_API.length + 1)));
              return json(res, removed ? 200 : 404, { removed });
            }
          } catch (e) {
            return json(res, 500, { error: (e as Error).message });
          }
          next();
        });
      }
    },

    resolveId(id) {
      if (id === REGISTRY || id === REGISTRY_URL) return RESOLVED_REGISTRY;
      if (id === STORIES) return RESOLVED_STORIES;
      if (id === GALLERY) return RESOLVED_GALLERY;
      if (id === ELEMENTS) return RESOLVED_ELEMENTS;
      if (id === MANIFEST) return RESOLVED_MANIFEST;
      return null;
    },

    load(id) {
      if (id === RESOLVED_REGISTRY) {
        const a = get().analysis();
        signature = wiringSignature(a, (f) => get().fileKey(f));
        if (a.errors.length)
          this.error(`Earkeep found ${a.errors.length} problem${a.errors.length > 1 ? "s" : ""}:\n\n${a.errors.join("\n\n")}`);
        return registryModule(a, (f) => get().fileKey(f), options.lazyElements !== false ? lazyPlan(a) : null);
      }
      if (id === RESOLVED_MANIFEST) return manifestModule(get().analysis(), (f) => get().fileKey(f));
      if (id === RESOLVED_ELEMENTS) {
        const a = get().analysis();
        const files = new Set([...a.components.map((c) => c.cls.file), ...[...a.recipes.values()].map((r) => r.cls.file)]);
        return [...files].map((f) => `import ${JSON.stringify(f)};`).join("\n");
      }
      if (id === RESOLVED_STORIES) return storiesModule(get().analysis(), config.command === "serve");
      if (id === RESOLVED_GALLERY && gallery) {
        return [
          `import "${REGISTRY}";`,
          `import "${ELEMENTS}";`,
          `import "${STORIES}";`,
          `import { startGallery } from "@earkeep/framework/gallery-ui";`,
          `startGallery(${JSON.stringify({ route: gallery.route, picks: gallery.picks, annotations: true })});`,
        ].join("\n");
      }
      return null;
    },

    transformIndexHtml: {
      order: "pre",
      handler() {
        return [{ tag: "script", attrs: { type: "module", src: REGISTRY_URL }, injectTo: "head" }];
      },
    },

    transform(code, id) {
      const file = id.split("?")[0];
      if (!file.endsWith(".ts") || file.endsWith(".d.ts") || file.includes("/node_modules/") || file.startsWith(FRAMEWORK_SRC)) return null;
      const p = get();
      const inSources = p.includes(file);
      // Outside the sources, a file the plugin still has to name types in: `value<T>()`, `provide<T>()`, or `container.load<T>()`.
      const usesValue = /from\s+["']@earkeep\/framework\/di["']/.test(code) && /\bvalue\s*</.test(code);
      const usesLoad = /from\s+["']@earkeep\/framework["']/.test(code) && /\.load\s*</.test(code);
      const usesFake = /from\s+["']@earkeep\/framework\/testing["']/.test(code) && /\bfake\s*</.test(code);
      const usesProvide = /from\s+["']@earkeep\/framework["']/.test(code) && /\bprovide\s*</.test(code);
      if (!inSources && !usesValue && !usesLoad && !usesFake && !usesProvide) return null;
      if (!inSources) p.addFile(file);
      if (inSources) shapes.set(filePath(file), classShapes(file, code));
      const result = transformSource(p, p.analysis(), file, code, inSources, {
        compileTemplates: options.compileTemplates ?? true,
        hot: config.command === "serve" && !config.isProduction,
        lazy: options.lazyElements !== false ? lazyPlan(p.analysis()) : null,
      });
      if (result.error) this.error(result.error);
      return result.code === code ? null : { code: result.code, map: null };
    },

    watchChange(id, change) {
      if (!project) return;
      if (change.event === "update") project.changed(id);
      else project.scan();
    },

    async handleHotUpdate(ctx) {
      if (!project) return;
      const file = filePath(ctx.file);
      project.changed(file);
      if (!file.endsWith(".ts") || !project.includes(file)) return;
      const graph = ctx.server.moduleGraph;
      const a = project.analysis();
      const next = wiringSignature(a, (f) => project!.fileKey(f));
      const before = shapes.get(file);
      const after = classShapes(file, await ctx.read());
      const structural = next !== signature || (before !== undefined && before !== after) || a.containers.has(file);
      signature = next;
      if (structural) {
        // Wiring, constructors or fields changed: instances would need to be built again. What this plugin
        // wrote into every other module depends on the wiring too (which classes register themselves, what a
        // template loads), so none of them is kept as it was transformed before.
        graph.invalidateAll();
        ctx.server.ws.send({ type: "full-reload" });
        return [];
      }
      if (a.stories.some((s) => filePath(s.file) === file)) {
        const stories = graph.getModuleById(RESOLVED_STORIES);
        if (stories) {
          graph.invalidateModule(stories);
          return [...ctx.modules, stories];
        }
      }
      return undefined;
    },
  };
}

const deps = (list: DepSpec[]) => JSON.stringify(list.map((d) => (d.kind === "props" ? { kind: "props" } : d)));

/** The arguments of a constructor or provider call, each asked of the container `c`. */
function depsCode(list: DepSpec[], props: string): string {
  return list
    .map((d) => {
      switch (d.kind) {
        case "props":
          return props;
        case "token":
          return `c.dep(${JSON.stringify(d.token)})`;
        case "lazy":
          return `c.lazy(${JSON.stringify(d.token)})`;
        case "factory":
          return `c.factory(${JSON.stringify(d.token)})`;
        // A parameter only an overlay can answer (the instance and a promise of its start): this container is
        // asked for the instance, so the argument is there and the code is valid JavaScript.
        case "started":
          return `c.dep(${JSON.stringify(d.token)})`;
        // Never reached: every caller leaves out recipes with an unresolved dependency, and the analysis
        // reports a provider's as an error before any code is written. A guard against a caller that forgets.
        /* v8 ignore next 2 */
        case "unresolved":
          throw new Error(`unresolved dependency ${d.text} has no code`);
      }
    })
    .join(", ");
}

/** Classes `container` builds below the root: those that need one of its providers, through the classes they
 * depend on (an interface counts as the one class implementing it). */
function buildsBelow(a: Analysis, providerTokens: Set<string>): string[] {
  const memo = new Map<string, Set<string>>();
  const needs = (token: string): Set<string> => {
    let set = memo.get(token);
    if (set) return set;
    set = new Set([token]);
    memo.set(token, set);
    const alias = a.aliases.get(token);
    if (alias) for (const t of needs(alias)) set.add(t);
    for (const dep of a.recipes.get(token)?.deps ?? []) {
      if (dep.kind === "token" || dep.kind === "lazy" || dep.kind === "factory") for (const t of needs(dep.token)) set.add(t);
    }
    return set;
  };
  const out: string[] = [];
  for (const r of a.recipes.values()) {
    if (r.deps.some((d) => d.kind === "unresolved")) continue;
    if ([...needs(r.cls.token)].some((t) => providerTokens.has(t))) out.push(r.cls.token);
  }
  return out;
}

/** With lazy elements: which elements and classes something loads on its own, so the registry need not. */
interface LazyPlan {
  /** Component files by tag. */
  tagFiles: Map<string, string>;
  /** The modules each element's overlay loads, which its loader starts together with the element. */
  tagServices: Map<string, string[]>;
  /** Classes whose modules what depends on them imports: the ViewModels of elements, what those depend on, and
   * what containers need. */
  loaded: Set<string>;
  /** Classes only an external view model reaches: built by the app, never by a container. */
  handedOver: Set<string>;
  /** Classes the containers' modules load themselves, so whatever has a container has them. */
  withContainers: Set<string>;
}

const lazyPlans = new WeakMap<Analysis, LazyPlan>();

function lazyPlan(a: Analysis): LazyPlan {
  let plan = lazyPlans.get(a);
  if (plan) return plan;
  const loaded = new Set<string>();
  const load = (token: string) => {
    const cls = a.aliases.get(token) ?? token;
    const recipe = a.recipes.get(cls);
    // Only a provider builds a class with a parameter nothing can inject: its module imports it.
    if (!recipe || loaded.has(cls) || recipe.deps.some((d) => d.kind === "unresolved")) return;
    loaded.add(cls);
    for (const d of recipe.deps) if ("token" in d && d.token && d.kind !== "props") load(d.token);
  };
  for (const c of a.containers.values()) {
    for (const pr of c.providers) for (const d of pr.deps) if ("token" in d && d.token && d.kind !== "props") load(d.token);
    c.eager.forEach(load);
  }
  // What the containers' own modules load (with what those classes load): there whenever the container
  // that builds it is, which is the one asked.
  const withContainers = new Set(loaded);
  for (const c of a.components) if (c.vmToken && !a.isExternal(c.vmToken)) load(c.vmToken);
  // What only an external view model reaches: an element hands it over at
  // runtime, so no container builds it, the registry leaves it out and
  // nothing loads it for it. Its module and what that imports stay where
  // the app put them (behind an `import()` of its own, say).
  const handedOver = new Set<string>();
  const reach = (token: string) => {
    const cls = a.aliases.get(token) ?? token;
    const recipe = a.recipes.get(cls);
    if (!recipe || loaded.has(cls) || handedOver.has(cls)) return;
    handedOver.add(cls);
    for (const d of recipe.deps) if ("token" in d && d.token && d.kind !== "props") reach(d.token);
  };
  for (const c of a.components) if (c.vmToken && a.isExternal(c.vmToken)) reach(c.vmToken);
  plan = {
    tagFiles: new Map(a.components.map((c) => [c.tag, c.cls.file])),
    tagServices: new Map(a.components.map((c) => [c.tag, overlayModules(c)])),
    loaded,
    withContainers,
    handedOver,
  };
  lazyPlans.set(a, plan);
  return plan;
}

/** The module that defines the class a token is built as, when the containers build it. */
function classFile(a: Analysis, token: string): string | undefined {
  return a.recipes.get(a.aliases.get(token) ?? token)?.cls.file;
}

function registryModule(a: Analysis, fileKey: (file: string) => string, lazy: LazyPlan | null = null): string {
  const lines = [`import { __ekRegistry } from ${JSON.stringify(INTERNAL)};`];
  const names = new Map<ClassInfo, string>();
  // Each class once: the components and the classes the registry builds are apart.
  const importClass = (cls: ClassInfo) => {
    const name = `c${names.size}`;
    names.set(cls, name);
    lines.push(`import { ${cls.name} as ${name} } from ${JSON.stringify(cls.file)};`);
    return name;
  };
  // With lazy elements, only the root: templates load the elements they hold, and code that makes an element
  // imports its module, which defines it.
  const components = a.components.filter((c) => c.cls.exported && (!lazy || c === a.root)).map((c) => importClass(c.cls));
  // A class with a parameter nothing can inject is never built automatically (a provider builds it).
  const buildable = [...a.recipes.values()].filter((r) => !r.deps.some((d) => d.kind === "unresolved"));
  // With lazy elements, a class registers itself from its module, which what depends on it loads.
  const make = buildable
    .filter((r) => !lazy?.loaded.has(r.cls.token) && !lazy?.handedOver.has(r.cls.token))
    .map((r) => `${JSON.stringify(r.cls.token)}: (c, p) => new ${importClass(r.cls)}(${depsCode(r.deps, "p")})`);
  const perElement = buildable.filter((r) => r.deps.some((d) => d.kind === "props")).map((r) => r.cls.token);
  let root = "null";
  if (a.root) {
    if (a.root.containerFile) lines.push(`import * as root from ${JSON.stringify(a.root.containerFile)};`);
    root = `{ tag: ${JSON.stringify(a.root.tag)}, module: ${a.root.containerFile ? "root" : "undefined"} }`;
    // The root's services load with the entry: nothing else could be on screen before them.
    for (const file of overlayModules(a.root)) lines.push(`import ${JSON.stringify(file)};`);
  }
  lines.push(
    `__ekRegistry({`,
    `  components: [${components.join(", ")}],`,
    `  make: {\n    ${make.join(",\n    ")}\n  },`,
    `  perElement: ${JSON.stringify(perElement)},`,
    `  builds: ${JSON.stringify(Object.fromEntries([...a.containers].map(([file, c]) => [fileKey(file), buildsBelow(a, new Set(c.providers.map((pr) => pr.token)))]).filter(([, list]) => list.length)))},`,
    `  aliases: ${JSON.stringify(Object.fromEntries(a.aliases))},`,
    `  root: ${root},`,
    `});`,
  );
  return lines.join("\n");
}

/** Everything generated code depends on: the registry, the containers, the component metadata. */
function wiringSignature(a: Analysis, fileKey: (file: string) => string): string {
  return JSON.stringify({
    errors: a.errors,
    registry: registryModule(a, fileKey),
    containers: [...a.containers].map(([file, c]) => [
      file,
      c.providers.map((pr) => [pr.name, pr.token, deps(pr.deps), pr.layer]),
      c.eager,
      c.layerFile,
    ]),
    components: a.components.map((c) => [c.cls.file, c.cls.name, c.kind, c.tag, c.vmToken, c.props]),
    declared: a.components.map(
      (c) => c.declared && [c.cls.name, c.declared.needs, c.declared.members.map((m) => [m.module, m.exportName, m.service])],
    ),
    services: [...a.services.files].map(([f, members]) => [f, members.map((m) => m.service.key)]),
  });
}

function storiesModule(a: Analysis, hot: boolean): string {
  const lines = [`import { __ekStories } from ${JSON.stringify(INTERNAL)};`];
  a.stories.forEach((s, i) => lines.push(`import * as s${i} from ${JSON.stringify(s.file)};`));
  lines.push(
    `__ekStories([${a.stories.map((s, i) => `{ file: ${JSON.stringify(s.file)}, module: s${i}, order: ${JSON.stringify(s.order)} }`).join(", ")}]);`,
  );
  // The gallery mounts the canvas again when a stories file changes.
  if (hot) lines.push(`if (import.meta.hot) import.meta.hot.accept();`);
  return lines.join("\n");
}

/** The gallery page: the app's stylesheets from index.html, then the gallery. */
function galleryPage(root: string): string {
  const index = filePath(root, "index.html");
  const source = existsSync(index) ? readFileSync(index, "utf8") : "";
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(source)?.[1] ?? "";
  const styles = [
    ...head.matchAll(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>|<style\b[\s\S]*?<\/style>|<link\b[^>]*rel=["']?icon["']?[^>]*>/gi),
  ].map((m) => m[0]);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gallery</title>
<script>window.__earkeepGallery = true;</script>
${styles.join("\n")}
<style>html, body { margin: 0; }</style>
</head>
<body>
<script type="module">import "${GALLERY}";</script>
</body>
</html>`;
}

function json(res: import("node:http").ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(data));
}

function body(req: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => resolveBody(data));
    req.on("error", reject);
  });
}

/** Every instance field the class declares, including constructor parameter properties and `declare` fields. */
function declaredFields(node: ts.ClassDeclaration): string[] {
  const isStatic = (n: ts.Node) => ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
  const out: string[] = [];
  for (const m of node.members) {
    if (ts.isPropertyDeclaration(m) && !isStatic(m) && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name))) out.push(m.name.text);
    if (ts.isConstructorDeclaration(m)) {
      for (const p of m.parameters) {
        const modifiers = ts.getModifiers(p) ?? [];
        if (modifiers.length && ts.isIdentifier(p.name)) out.push(p.name.text);
      }
    }
  }
  return out;
}

/** Instance fields declared readonly, including constructor parameter properties. */
function readonlyFields(node: ts.ClassDeclaration): string[] {
  const isReadonly = (n: ts.Node) => ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword);
  const isStatic = (n: ts.Node) => ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
  const out: string[] = [];
  for (const m of node.members) {
    if (ts.isPropertyDeclaration(m) && isReadonly(m) && !isStatic(m) && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name)))
      out.push(m.name.text);
    if (ts.isConstructorDeclaration(m)) {
      for (const p of m.parameters) if (isReadonly(p) && ts.isIdentifier(p.name)) out.push(p.name.text);
    }
  }
  return out;
}

function hasPrivateNames(node: ts.ClassLikeDeclaration): boolean {
  return node.members.some((m) => m.name !== undefined && ts.isPrivateIdentifier(m.name));
}

/** A module can replace itself in place when everything it exports at runtime is an instrumented class without #private names. */
function hotSwappable(source: ts.SourceFile, instrumented: Set<string>): boolean {
  let exportsSomething = false;
  for (const st of source.statements) {
    if (ts.isClassDeclaration(st) && hasPrivateNames(st)) return false;
    if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) continue;
    if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly || (st.exportClause && ts.isNamedExports(st.exportClause) && st.exportClause.elements.every((e) => e.isTypeOnly)))
        continue;
      return false;
    }
    if (ts.isExportAssignment(st)) return false;
    const modifiers = ts.canHaveModifiers(st) ? (ts.getModifiers(st) ?? []) : [];
    if (!modifiers.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (
      ts.isClassDeclaration(st) &&
      st.name &&
      instrumented.has(st.name.text) &&
      !modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
    ) {
      exportsSomething = true;
      continue;
    }
    return false;
  }
  return exportsSomething;
}

/** What a hot update cannot patch: constructors, fields, base classes, static settings other than styles. */
export function classShapes(file: string, code: string): string {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false);
  const shapes: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isClassDeclaration(node) || ts.isClassExpression(node)) && hasPrivateNames(node)) {
      // Methods that use #private names only work on instances of the class that declared them.
      shapes.push(`private ${node.getText(source)}`);
    } else if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      shapes.push(`class ${node.name?.text ?? ""} ${node.heritageClauses?.map((h) => h.getText(source)).join(" ") ?? ""}`);
      for (const m of node.members) {
        if (ts.isConstructorDeclaration(m)) shapes.push(m.getText(source));
        else if (ts.isPropertyDeclaration(m) && m.name.getText(source) !== "styles") shapes.push(m.getText(source));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return shapes.join("\n");
}

interface Edit {
  pos: number;
  /** Replace up to here; an insertion when not set. */
  end?: number;
  text: string;
}

/** Expressions that cannot read observable state: they are passed as values, not thunks. */
function readsNothing(e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return (
    ts.isArrowFunction(e) ||
    ts.isFunctionExpression(e) ||
    ts.isStringLiteral(e) ||
    ts.isNumericLiteral(e) ||
    ts.isNoSubstitutionTemplateLiteral(e) ||
    ts.isIdentifier(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword
  );
}

/** `html` tagged templates → `__ekHtml(__ekT0, [values])`, with the markup scanned and planned now instead of at runtime. */
/** The modules `source` imports for good: for their effect (`import "./x.ts"`), or for a binding it uses as a
 * value. An import of types only, or of bindings used only as types, the compiler drops, so it loads nothing. */
function importedHere(source: ts.SourceFile, file: string, options: ts.CompilerOptions): Set<string> {
  const values = new Set<string>();
  const walk = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword) return;
    if (ts.isIdentifier(node)) values.add(node.text);
    ts.forEachChild(node, walk);
  };
  walk(source);
  const out = new Set<string>();
  for (const st of source.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    const clause = st.importClause;
    let used = !clause;
    if (clause && !clause.isTypeOnly) {
      if (clause.name && values.has(clause.name.text)) used = true;
      const named = clause.namedBindings;
      if (named && ts.isNamespaceImport(named) && values.has(named.name.text)) used = true;
      if (named && ts.isNamedImports(named) && named.elements.some((el) => !el.isTypeOnly && values.has(el.name.text))) used = true;
    }
    if (!used) continue;
    const target = ts.resolveModuleName(st.moduleSpecifier.text, file, options, ts.sys).resolvedModule?.resolvedFileName;
    if (target) out.add(filePath(target));
  }
  return out;
}

function compileTemplates(
  source: ts.SourceFile,
  file: string,
  edits: Edit[],
  helpers: Set<string>,
  lazy: LazyPlan | null,
  imported: Set<string>,
): string | undefined {
  const local = new Set<string>();
  for (const st of source.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== "@earkeep/framework")
      continue;
    const named = st.importClause?.namedBindings;
    if (named && ts.isNamedImports(named) && !st.importClause!.isTypeOnly) {
      for (const el of named.elements) if ((el.propertyName ?? el.name).text === "html") local.add(el.name.text);
    }
  }
  if (!local.size) return;
  const hoisted: string[] = [];
  let error: string | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && local.has(node.tag.text) && !node.typeArguments) {
      const tpl = node.template;
      const strings = ts.isNoSubstitutionTemplateLiteral(tpl)
        ? [tpl.text]
        : [tpl.head.text, ...tpl.templateSpans.map((s) => s.literal.text)];
      let planned;
      try {
        planned = planMarkup(scan(strings));
      } catch (e) {
        if (!(e instanceof ScanError)) throw e;
        const { line, character } = source.getLineAndCharacterOfPosition(node.getStart());
        error ??= `${e.message}\n  at ${file}:${line + 1}:${character + 1}`;
        return;
      }
      const name = `__ekT${hoisted.length}`;
      const expressions = ts.isNoSubstitutionTemplateLiteral(tpl) ? [] : tpl.templateSpans.map((span) => span.expression);
      const thunks = expressions.map((e) => (readsNothing(e) ? 0 : 1));
      // With lazy elements: a loader for each element of another module the template holds.
      const loaders = lazy
        ? [...new Set([...planned.html.matchAll(/<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g)].map((m) => m[1]))]
            // Not an element of this module, nor of one it imports for good: that one is loaded with it, and a
            // loader would split nothing off.
            .filter(
              (tag) =>
                lazy.tagFiles.has(tag) &&
                filePath(lazy.tagFiles.get(tag)!) !== filePath(file) &&
                !imported.has(filePath(lazy.tagFiles.get(tag)!)),
            )
            .map((tag) => {
              const load = `import(${JSON.stringify(lazy.tagFiles.get(tag))})`;
              // The element's services start loading with it; a failure is the overlay's to report, not this loader's.
              const services = lazy.tagServices.get(tag)!.map((f) => `import(${JSON.stringify(f)}).catch(() => {})`);
              return `${JSON.stringify(tag)}: () => ${services.length ? `Promise.all([${load}, ${services.join(", ")}]).then(([m]) => m)` : load}`;
            })
        : [];
      const lazyArg = thunks.some(Boolean) ? JSON.stringify(thunks) : "undefined";
      hoisted.push(
        `const ${name} = __ekCompiled(${JSON.stringify(planned.html)}, ${JSON.stringify(planned.parts)}, ${planned.single}${loaders.length ? `, ${lazyArg}, { ${loaders.join(", ")} }` : thunks.some(Boolean) ? `, ${lazyArg}` : ""});`,
      );
      helpers.add("__ekCompiled");
      helpers.add("__ekHtml");
      const start = node.getStart();
      if (ts.isNoSubstitutionTemplateLiteral(tpl)) {
        edits.push({ pos: start, end: node.end, text: `__ekHtml(${name}, [])` });
      } else {
        edits.push({ pos: start, end: tpl.head.end, text: `__ekHtml(${name}, [` });
        tpl.templateSpans.forEach((span, i) => {
          const last = i === tpl.templateSpans.length - 1;
          edits.push({ pos: span.expression.end, end: span.literal.end, text: last ? "])" : ", " });
          if (thunks[i]) {
            // A thunk: the part evaluates it in its own reactive scope.
            edits.push({ pos: span.expression.getStart(), text: "() => (" });
            edits.push({ pos: span.expression.end, text: ")" });
          }
          visit(span.expression);
        });
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (hoisted.length) edits.push({ pos: 0, text: hoisted.join("\n") + "\n" });
  return error;
}

function transformSource(
  p: Project,
  a: Analysis,
  file: string,
  code: string,
  inSources: boolean,
  options: { compileTemplates: boolean; hot: boolean; lazy: LazyPlan | null },
): { code: string; error?: string } {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const edits: Edit[] = [];
  const helpers = new Set<string>();
  const instrumented = new Set<string>();
  const program = p.program();
  // In the program: a file of the sources, or one transform() added to it.
  const typed = program.getSourceFile(filePath(file))!;

  /** With lazy elements: load the module of the class a token is built as. */
  const imported = new Set<string>();
  const importClassOf = (token: string) => {
    const target = classFile(a, token);
    if (!target || filePath(target) === filePath(file) || imported.has(filePath(target))) return;
    imported.add(target);
    edits.push({ pos: 0, text: `import ${JSON.stringify(target)};\n` });
  };

  if (inSources) {
    const visit = (node: ts.Node) => {
      if (ts.isClassDeclaration(node) && node.name) instrumentClass(node, a.byFileAndName.get(`${filePath(file)}#${node.name.text}`));
      ts.forEachChild(node, visit);
    };
    const instrumentClass = (node: ts.ClassDeclaration, info: ClassInfo | undefined) => {
      if (!info || info.extendsOther) return;
      const name = node.name!.text;
      instrumented.add(name);
      const component = a.components.find((c) => c.cls === info);
      const isComponent = !!component || isComponentChain(info);
      const call = `__ekObserve(this, new.target, ${name});`;
      helpers.add("__ekObserve");
      const ctor = node.members.find((m): m is ts.ConstructorDeclaration => ts.isConstructorDeclaration(m) && !!m.body);
      if (ctor) {
        edits.push({ pos: ctor.body!.end - 1, text: `\n${call}\n` });
      } else {
        const derived = node.heritageClauses?.some((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
        edits.push({
          pos: node.members.pos,
          text: derived ? `\nconstructor(...args: any[]) { super(...args); ${call} }\n` : `\nconstructor() { ${call} }\n`,
        });
      }
      const readonly = readonlyFields(node);
      const fields = declaredFields(node);
      // Readonly fields, then every declared field: instances are observed without inspecting each one.
      const readonlyArg = readonly.length || fields.length ? `, ${JSON.stringify(readonly)}, ${JSON.stringify(fields)}` : "";
      if (component?.declared) {
        eraseDecorator(p, info, edits);
      }
      // Edits at one place land in the reverse of the order they are pushed.
      const overlay = component?.declared && registration(name, component, (f) => relative(p.root, f).split(sep).join("/"));
      if (overlay) {
        helpers.add("__ekOverlay");
        edits.push({ pos: node.end, text: overlay.after });
      }
      if (component) {
        helpers.add("__ekComponent");
        const meta = { kind: component.kind, tag: component.tag, token: component.vmToken, props: component.props };
        edits.push({ pos: node.end, text: `\n${name} = __ekComponent(${name}, ${JSON.stringify(meta)}${readonlyArg});` });
        if (overlay) edits.push({ pos: node.end, text: overlay.before });
        // With lazy elements, an element loads its ViewModel's class: nothing else imports it.
        if (options.lazy && component.vmToken) importClassOf(component.vmToken);
      } else if (!isComponent) {
        helpers.add("__ekObservable");
        edits.push({ pos: node.end, text: `\n${name} = __ekObservable(${name}, ${JSON.stringify(info.token)}${readonlyArg});` });
        const recipe = a.recipes.get(info.token);
        if (options.lazy?.loaded.has(info.token) && recipe) {
          // The class says how to build it, and loads the classes it depends on, as the registry did.
          helpers.add("__ekMake");
          edits.push({
            pos: node.end,
            text: `\n__ekMake(${JSON.stringify(info.token)}, (c, p) => new ${name}(${depsCode(recipe.deps, "p")}));`,
          });
          for (const d of recipe.deps) if ("token" in d && d.token && d.kind !== "props") importClassOf(d.token);
        }
      }
    };
    visit(source);
    eraseContainerImport(source, edits);
    const markers = fnMarkers(a, file);
    if (markers) {
      helpers.add("__ekFn");
      edits.push({ pos: code.length, text: markers });
    }

    const container = a.containers.get(filePath(file));
    if (container && options.lazy) {
      for (const pr of container.providers)
        for (const d of pr.deps) if ("token" in d && d.token && d.kind !== "props") importClassOf(d.token);
      container.eager.forEach(importClassOf);
    }
    if (container) {
      if (container.layerFile) edits.push({ pos: 0, text: `import * as __ekLayer from ${JSON.stringify(container.layerFile)};\n` });
      // Each provider is called through its module, so an export under another name works too.
      const providers = container.providers.map(
        (pr) =>
          `{ token: ${JSON.stringify(pr.token)}, make: (c, m) => ${pr.layer ? "__ekLayer" : "m"}[${JSON.stringify(pr.name)}](${depsCode(pr.deps, "c.props")}) }`,
      );
      edits.push({
        pos: code.length,
        text: `\nexport const __ekContainer = { file: ${JSON.stringify(p.fileKey(file))}, providers: [${providers.join(", ")}], eager: ${JSON.stringify(container.eager)} };\n`,
      });
    }
  }

  // value<T>(instance) → value<T>("token", instance)
  // container.load<T>() → container.load<T>("token", () => import("<the module of the class T is built as>"))
  let error: string | undefined;
  {
    const checker = program.getTypeChecker();
    const valueCalls = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "load" &&
        node.typeArguments?.length === 1 &&
        node.arguments.length === 0
      ) {
        const decl = checker.getSymbolAtLocation(node.expression.name)?.declarations?.[0];
        // The framework's Container, from its source or the declarations a project checks against.
        const owner = decl?.parent;
        if (
          decl &&
          owner &&
          (ts.isInterfaceDeclaration(owner) || ts.isClassDeclaration(owner)) &&
          owner.name?.text === "Container" &&
          /framework(?:-types)?[\\/](?:.*[\\/])?container\.(?:d\.)?ts$/.test(decl.getSourceFile().fileName)
        ) {
          const spec = p.typeSpec(node.typeArguments[0]);
          if (spec.kind !== "token") {
            error = `container.load<${node.typeArguments[0].getText()}>() in ${file}: the type argument must be a named interface or class.`;
          } else {
            // A class the containers' modules load is there already; any other, the call loads.
            const cls = a.aliases.get(spec.token) ?? spec.token;
            const target = options.lazy?.withContainers.has(cls) ? undefined : classFile(a, spec.token);
            edits.push({
              pos: node.arguments.pos,
              text: target ? `${JSON.stringify(spec.token)}, () => import(${JSON.stringify(target)})` : JSON.stringify(spec.token),
            });
          }
        }
      }
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.typeArguments?.length &&
        ["value", "fake", "provide"].includes(p.frameworkName(node.expression) ?? "")
      ) {
        const spec = p.typeSpec(node.typeArguments[0]);
        if (spec.kind !== "token") {
          error = `${node.expression.getText()}<${node.typeArguments[0].getText()}>() in ${file}: the type argument must be a named interface or class.`;
        } else {
          // provide<T>(host, instance) → provide<T>(host, "token", instance): the host comes first.
          if (p.frameworkName(node.expression) === "provide") {
            edits.push({ pos: node.arguments[0].end, text: `, ${JSON.stringify(spec.token)}` });
          } else edits.push({ pos: node.arguments.pos, text: `${JSON.stringify(spec.token)}, ` });
        }
      }
      ts.forEachChild(node, valueCalls);
    };
    if (typed.text === code) valueCalls(typed);
  }

  function isComponentChain(info: ClassInfo): boolean {
    for (let c: ClassInfo | undefined = info; c; c = c.base) if (c.frameworkBase) return true;
    return false;
  }

  if (inSources && options.compileTemplates)
    error ??= compileTemplates(
      source,
      file,
      edits,
      helpers,
      options.lazy,
      options.lazy ? importedHere(source, file, program.getCompilerOptions()) : new Set(),
    );
  const swappable = hotSwappable(source, instrumented);
  if (inSources && options.hot && !a.containers.has(filePath(file)) && swappable) {
    edits.push({ pos: code.length, text: `\nif (import.meta.hot) import.meta.hot.accept();\n` });
  }
  if (inSources && options.hot && instrumented.size) {
    // The runtime keeps the classes of a module that ran again unchanged, and reloads the page for one that changed
    // but cannot be patched in place.
    helpers.add("__ekModule");
    const hash = createHash("sha1").update(code).digest("hex").slice(0, 12);
    edits.push({ pos: 0, text: `__ekModule(${JSON.stringify(hash)}, ${swappable});\n` });
    edits.push({ pos: code.length, text: `\n__ekModule(null);\n` });
  }

  if (helpers.size) edits.push({ pos: 0, text: `import { ${[...helpers].join(", ")} } from ${JSON.stringify(INTERNAL)};\n` });
  // Back to front; at the same position a replacement first (an insertion
  // applied before it would shift the text it replaces: a part whose
  // expression is itself a template begins where the part's thunk goes), then
  // the insertions, the one pushed last first in the output.
  const replaces = (e: Edit) => (e.end !== undefined && e.end > e.pos ? 0 : 1);
  const ordered = edits.map((e, i) => ({ ...e, i })).sort((x, y) => y.pos - x.pos || replaces(x) - replaces(y) || x.i - y.i);
  let out = code;
  for (const e of ordered) out = out.slice(0, e.pos) + e.text + out.slice(e.end ?? e.pos);
  return { code: out, error };
}
