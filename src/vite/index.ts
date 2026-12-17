import ts from "typescript";
import { dirname, extname, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Plugin, ResolvedConfig } from "vite";
import { scan, ScanError, splitModifiers } from "../scan.ts";
import { boundHandler, isEventType, unwrap } from "./bind/handler.ts";
import { lowerBinds, type BindEnv } from "./bind/attr.ts";
import { planMarkup } from "./plan.ts";
import { isJsx, lowerJsx, JsxNodeError, type JsxContext } from "./jsx.ts";
import { JsxError } from "../jsx_names.ts";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { AnnotationStore, type AnnotationInput } from "./annotations.ts";
import type { StoryRef } from "./graph_stories.ts";
import { GRAPH_EVENT, GRAPH_MODULE, RESOLVED_GRAPH_MODULE, graphModule, graphStories, serveGraph } from "./graph_server.ts";
import { filePath } from "./paths.ts";
import type { BuildTables } from "../resume/wire.ts";
import {
  RESUME_DEV_URL,
  RESUME_FILE,
  RESUME_TABLES_ID,
  resumeModule,
  resumeTables,
  resumeTablesModule,
  type ResumeElement,
} from "../resume/generate.ts";
import { Project } from "./analyze.ts";
import type { Analysis, Checks, ClassInfo, ComponentInfo, DepSpec } from "./types.ts";
import {
  declarationsFile,
  eraseContainerImport,
  eraseDecorator,
  fnMarkers,
  manifestModule,
  overlayModules,
  chunkClosure,
  registration,
  report,
} from "./overlays.ts";

export interface EarkeepOptions {
  /** Source files to scan, default "src/**\/*.{ts,tsx}". */
  include?: string;
  /** Of the files `include` matches, those to scan, by path (absolute, with forward slashes) and text: for sources a
   * glob cannot name, such as every file that imports the framework. Asked again when a file is added or changes. */
  filter?: (file: string, code: string) => boolean;
  /** Stories glob, default "src/**\/*.stories.{ts,tsx}". */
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
  /** The root view's class name, when index.html does not hold its element because the entry appends it. */
  root?: string;
  /** Folders of the apps this scan holds, when it holds several (a gallery or a test run over every app). Two apps may
   * each define an element with the same tag, because an app is only ever built with the packages it uses; any other
   * two elements with one tag (in a package, or an app and a package) stay a build error (BLD-3). Resolved against the
   * Vite root. Default: none, and every element is in one scope. */
  appFolders?: string[];
  /** HTML pages (globs under the root) that start an app. The scripts they load are entry modules and the elements in
   * their body are entries: the graph marks what they make and put in the page as `entry`, so a box nothing renders,
   * provides or creates is an entry or unused. */
  entries?: string[];
  /** Where to write the generated declarations that type `mount()` and `story()` against each view's declared
   * Needs (a `.d.ts` the project's tsconfig includes), relative to the root. Not written when unset. */
  declarations?: string;
  /** How each check reports: "error" (a build error), "warn" (the build reports it and goes on) or
   * "off". `functionProps` (BLD-13, a function given as a prop) and `eventFreeHandlers` (BLD-15, a ViewModel that takes an
   * event, a by-path handler that cannot take one) default to "error"; `closureHandlers` (BLD-14, an arrow function as an
   * event handler) to "off"; `privateGetters` (BLD-22, a getter that reads only `#` fields) to "error". "warn" is for a project moving its code to the rule. */
  checks?: Partial<Checks>;
  gallery?:
    | false
    | {
        route?: string;
        picks?: Record<string, string[]>;
        annotations?: string;
      };
  /** The graph page of views, ViewModels and services (default "/__graph", on whenever the gallery is on, which links
   * to it). Set it to serve the page without the gallery, as an app's own gallery does, or to false to switch it off.
   * `stylesheet` is a CSS module the page loads to restyle itself (the custom properties documented in
   * `graph_style.ts`); `apps` names the apps by their root views, which groups the boxes by the apps that use them.
   * `stories` links each view and element to the stories that draw it: `files` is their glob (default: the stories the gallery
   * imports) and `url` the address a story opens at (default: the gallery's `?story=<title>/<name>`; a story it
   * answers null for is not linked). Without a gallery and a `url`, the graph does not link stories. */
  graph?:
    | false
    | {
        route?: string;
        stylesheet?: string;
        apps?: { name: string; root: string }[];
        stories?: { files?: string; url?: (story: StoryRef) => string | null };
      };
}

const REGISTRY = "virtual:earkeep/registry";
const STORIES = "virtual:earkeep/stories";
/** The browser's runtime entry of a resumable page: its tables, a loader for each element, and `wake`. */
const RESUME = "virtual:earkeep/resume";
const RESUME_URL = RESUME_DEV_URL;
const RESOLVED_RESUME = "\0earkeep:resume";
/** The server's half of the same tables: `{ v, tags }`. */
const RESUME_TABLES = RESUME_TABLES_ID;
const RESOLVED_RESUME_TABLES = "\0earkeep:resume-tables";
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
/** The server renderer's modules (src/ssr): a build for the browser must hold none of them. */
const SERVER_RENDERER = filePath(fileURLToPath(new URL("../ssr", import.meta.url))) + "/";

export default function earkeep(options: EarkeepOptions = {}): Plugin {
  let config: ResolvedConfig;
  let project: Project | null = null;
  /** For deciding between a hot update and a full reload. */
  const shapes = new Map<string, string>();
  /** The events the templates of a file bind, by file, for the analysis and the text they were found in (BLD-18). */
  const bound = new Map<string, { a: Analysis; code: string; events: Map<string, boolean> }>();
  /** The events the templates of the elements' modules bind, each with whether one of them is bound `.prevent`: the head bootstrap listens for the ones beyond its ten. */
  const boundEvents = (a: Analysis): Map<string, boolean> => {
    const all = new Map<string, boolean>();
    for (const file of new Set(a.components.map((c) => c.cls.file))) {
      const code = readFileSync(file, "utf8");
      let found = bound.get(file);
      if (found?.a !== a || found.code !== code) {
        const seen = new Map<string, boolean>();
        transformSource(get(), a, file, code, true, { compileTemplates: true, hot: false, lazy: null, checks: get().checks, seen });
        bound.set(file, (found = { a, code, events: seen }));
      }
      for (const [name, prevented] of found.events) all.set(name, all.get(name) === true || prevented);
    }
    return all;
  };
  /** What the build said about an event name it cannot list, so that the load and the bundle's write say it once. */
  const warned = new Set<string>();
  const warnOnce = (ctx: { warn(message: string): void }) => (message: string) => {
    if (warned.has(message)) return;
    warned.add(message);
    ctx.warn(message);
  };
  let signature: string | null = null;
  /** Files that came into the sources or left them (added, deleted, or an edit the filter option answers differently
   * for), until the reload for them: Vite tells watchChange first, which is where the project learns of it, and the
   * watcher listener or hot update that reloads comes after, when the project no longer knows what the file was. */
  const moved = new Set<string>();
  const changed = (p: Project, file: string) => {
    if (p.changed(file)) moved.add(filePath(file));
  };
  const rescan = (p: Project, file: string) => {
    const was = p.includes(file);
    p.scan();
    if (was !== p.includes(file)) moved.add(filePath(file));
  };
  const gallery =
    options.gallery === false
      ? null
      : {
          route: options.gallery?.route ?? "/__gallery",
          picks: options.gallery?.picks ?? { theme: ["light", "dark"] },
          annotations: options.gallery?.annotations ?? ".earkeep",
        };
  const graphRoute =
    options.graph === false || (options.graph === undefined && !gallery)
      ? null
      : {
          route: options.graph?.route ?? "/__graph",
          gallery: gallery?.route ?? null,
          stylesheet: options.graph?.stylesheet ?? null,
          apps: options.graph?.apps ?? [],
          stories: graphStories(options.graph?.stories, gallery?.route ?? null),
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
      include: options.include ?? "src/**/*.{ts,tsx}",
      filter: options.filter,
      stories: options.stories ?? "src/**/*.stories.{ts,tsx}",
      tagPrefix: options.tagPrefix ?? "x",
      mode: config.mode,
      external: options.external,
      boundaries: options.boundaries,
      root: options.root,
      apps: options.appFolders?.map((f) => filePath(config.root, f)),
      entries: options.entries,
      checks: options.checks,
    }));

  return {
    name: "earkeep",
    enforce: "pre",
    /** For the earkeep command, and for the server renderer's plugin (src/ssr/vite.ts), which refuses an app built without server rendering. */
    api: { gallery, serverRender, report: () => report(get().analysis(), (f) => relative(config.root, f).split(sep).join("/")) },

    config(user, env) {
      // A user's `inline: true` already loads everything through Vite, and an array merged into it would break it.
      const inlineAll = (user as { test?: { server?: { deps?: { inline?: unknown } } } }).test?.server?.deps?.inline === true;
      return {
        // Read by the framework's sources; outside Vite every feature stays on.
        define: {
          "import.meta.env.EARKEEP_SERVER_RENDER": JSON.stringify(serverRender),
          "import.meta.env.EARKEEP_HOT": JSON.stringify(env.command === "serve"),
        },
        test: {
          setupFiles: [fileURLToPath(new URL(`../testing_setup${extname(import.meta.url)}`, import.meta.url))],
          // The framework's testing modules import the plugin's virtual modules, which only Vite's own loader knows: an
          // installed copy (under node_modules) is otherwise left to Node's.
          ...(inlineAll ? {} : { server: { deps: { inline: ["@earkeep/framework"] } } }),
        },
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
            value: createHash("sha1").update(wiringSignature(a)).digest("hex"),
          };
        return digest.value;
      });
    },

    configResolved(resolved) {
      config = resolved;
    },

    buildStart() {
      writeDeclarations();
      // The renderer names the runtime entry in the pages it writes: its own chunk (its exports kept: the bootstrap calls `wake`), in the manifest under the module's id.
      if (serverRender && config.command === "build" && !config.build.ssr && !config.build.lib)
        this.emitFile({ type: "chunk", id: RESUME, name: "resume", preserveSignature: "allow-extension" });
    },

    configureServer(server) {
      // A source file added or removed: the registry, stories and containers are generated again.
      const sourcesChanged = (file: string) => {
        if (!project || !/\.tsx?$/.test(file) || file.endsWith(".d.ts")) return;
        rescan(project, file);
        if (!moved.delete(filePath(file))) return;
        // A new class can change what every module this plugin transformed registers or loads.
        server.moduleGraph.invalidateAll();
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", sourcesChanged);
      server.watcher.on("unlink", sourcesChanged);
      if (graphRoute)
        serveGraph(
          server,
          graphRoute,
          () => get().analysis(),
          config.root,
          (token) => get().packageOfToken(token),
        );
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
      if (id === RESUME || id === RESUME_URL) return RESOLVED_RESUME;
      if (id === RESUME_TABLES) return RESOLVED_RESUME_TABLES;
      if (id === STORIES) return RESOLVED_STORIES;
      if (id === GALLERY) return RESOLVED_GALLERY;
      if (id === GRAPH_MODULE) return RESOLVED_GRAPH_MODULE;
      if (id === ELEMENTS) return RESOLVED_ELEMENTS;
      if (id === MANIFEST) return RESOLVED_MANIFEST;
      return null;
    },

    load(id) {
      // The entry of the page: the problems the analysis found stop the build here.
      const entry = () => {
        const a = get().analysis();
        signature = wiringSignature(a);
        if (a.errors.length)
          this.error(`Earkeep found ${a.errors.length} problem${a.errors.length > 1 ? "s" : ""}:\n\n${a.errors.join("\n\n")}`);
        for (const warning of a.warnings) this.warn(warning);
        return a;
      };
      if (id === RESOLVED_REGISTRY) {
        const a = entry();
        return registryModule(a, options.lazyElements !== false ? lazyPlan(a) : null);
      }
      if (id === RESOLVED_RESUME_TABLES) return resumeTablesModule(resumeTablesOf(entry(), boundEvents, warnOnce(this)));
      if (id === RESOLVED_RESUME) {
        const a = entry();
        return resumeModule(
          RESUME_TABLES,
          INTERNAL,
          resumeElements(a),
          pageElements(a).map((c) => c.tag),
          options.lazyElements === false ? REGISTRY : null,
        );
      }
      if (id === RESOLVED_MANIFEST) return manifestModule(get().analysis(), (f) => get().fileKey(f));
      if (id === RESOLVED_ELEMENTS) {
        const a = get().analysis();
        // An element whose tag another app defines too is left out: one document holds one element to a tag, so a test or story
        // that draws it imports its class, which defines it.
        const files = new Set([
          ...a.components.filter((c) => a.viewKey(c) === c.tag).map((c) => c.cls.file),
          ...[...a.recipes.values()].map((r) => r.cls.file),
        ]);
        return [...files].map((f) => `import ${JSON.stringify(f)};`).join("\n");
      }
      if (id === RESOLVED_STORIES) return storiesModule(get().analysis(), config.command === "serve");
      if (id === RESOLVED_GRAPH_MODULE && graphRoute) return graphModule(graphRoute);
      if (id === RESOLVED_GALLERY && gallery) {
        return [
          `import "${REGISTRY}";`,
          `import "${ELEMENTS}";`,
          `import "${STORIES}";`,
          `import { startGallery } from "@earkeep/framework/gallery_ui";`,
          `startGallery(${JSON.stringify({ route: gallery.route, picks: gallery.picks, annotations: true, graph: graphRoute?.route ?? null })});`,
        ].join("\n");
      }
      return null;
    },

    transformIndexHtml: {
      order: "pre",
      handler() {
        // A server-rendered app wakes elements instead of defining them all up front (nothing loads before a wake).
        return [{ tag: "script", attrs: { type: "module", src: serverRender ? RESUME_URL : REGISTRY_URL }, injectTo: "head" }];
      },
    },

    // The entry names the root's view and its services in dynamic imports, so they are fetched one after the other
    // once it has run, a wait before anything is drawn: the page asks for them with the entry.
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        // The server's own build holds the renderer; any other bundle is the browser's. (The tests of this hook hand it a config without a build.)
        if (config.build && !config.build.ssr) {
          const leaked = Object.values(bundle).flatMap((chunk) =>
            chunk.type === "chunk" ? Object.keys(chunk.modules).filter((id) => filePath(id).startsWith(SERVER_RENDERER)) : [],
          );
          if (leaked.length)
            this.error(
              `The server renderer is in a browser bundle (${leaked.map((id) => relative(FRAMEWORK_SRC, id)).join(", ")}). ` +
                "Something imports @earkeep/framework/ssr from code the browser loads; only the server's entry may (docs/ssr.html#SSR-21).",
            );
        }
        // The runtime entry's file and the tables, for the renderer to read beside the bundle (the browser's build only).
        const resume = Object.values(bundle).find((c) => c.type === "chunk" && c.isEntry && c.facadeModuleId === RESOLVED_RESUME);
        if (resume) {
          const source = JSON.stringify({
            entry: config.base + resume.fileName,
            tables: resumeTablesOf(get().analysis(), boundEvents, warnOnce(this)),
          });
          this.emitFile({ type: "asset", fileName: RESUME_FILE, source });
        }
        const html = bundle["index.html"];
        const root = project?.analysis().root;
        if (!root || !html || html.type !== "asset" || typeof html.source !== "string") return;
        const present = html.source;
        const links = chunkClosure(bundle as never, [root.cls.file, ...overlayModules(root)], (id) => filePath(id))
          .filter((name) => !present.includes(`"${config.base}${name}"`))
          .map((name) => `    <link rel="modulepreload" crossorigin href="${config.base}${name}">\n`);
        if (links.length) html.source = present.replace("</head>", `${links.join("")}  </head>`);
      },
    },

    transform(code, id) {
      const file = id.split("?")[0];
      if (!/\.tsx?$/.test(file) || file.endsWith(".d.ts") || file.includes("/node_modules/") || file.startsWith(FRAMEWORK_SRC)) return null;
      const p = get();
      const inSources = p.includes(file);
      // Outside the sources, a file the plugin still has to name types in: `fake<T>()` or `provide<T>()`.
      const usesFake = /from\s+["']@earkeep\/framework\/testing["']/.test(code) && /\bfake\s*</.test(code);
      const usesProvide = /from\s+["']@earkeep\/framework["']/.test(code) && /\bprovide\s*</.test(code);
      if (!inSources && !usesFake && !usesProvide) return null;
      if (!inSources) p.addFile(file);
      if (inSources) shapes.set(filePath(file), classShapes(file, code));
      const result = transformSource(p, p.analysis(), file, code, inSources, {
        compileTemplates: options.compileTemplates ?? true,
        hot: config.command === "serve" && !config.isProduction,
        lazy: options.lazyElements !== false ? lazyPlan(p.analysis()) : null,
        checks: p.checks,
      });
      if (result.error) this.error(result.error);
      // One warning for the file, so a project moving to a rule sees its findings together.
      if (result.warnings.length)
        this.warn(
          `${result.warnings.length} finding${result.warnings.length > 1 ? "s" : ""} in ${file}:\n\n${result.warnings.join("\n\n")}`,
        );
      return result.code === code ? null : { code: result.code, map: null };
    },

    watchChange(id, change) {
      if (!project) return;
      if (change.event === "update") changed(project, id);
      else rescan(project, id);
    },

    async handleHotUpdate(ctx) {
      if (!project) return;
      const file = filePath(ctx.file);
      changed(project, file);
      // An edit can bring a file into the sources or take it out, which changes the wiring.
      const wasMoved = moved.delete(file);
      if (!/\.tsx?$/.test(file) || !(wasMoved || project.includes(file))) return;
      if (graphRoute) ctx.server.ws.send({ type: "custom", event: GRAPH_EVENT });
      const graph = ctx.server.moduleGraph;
      const a = project.analysis();
      const next = wiringSignature(a);
      const before = shapes.get(file);
      const after = classShapes(file, await ctx.read());
      const structural = wasMoved || next !== signature || (before !== undefined && before !== after);
      signature = next;
      // The build id hashes the text of the modules that define elements: a new one is read for the next request.
      const tables = graph.getModuleById(RESOLVED_RESUME_TABLES);
      if (tables) graph.invalidateModule(tables);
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

/** With lazy elements: which module defines each element, and which modules its overlay loads. */
interface LazyPlan {
  /** The modules each element's overlay loads, which its loader starts together with the element. */
  services: Map<ComponentInfo, string[]>;
  /** The element a template in a file draws with a tag. */
  of: (tag: string, fromFile: string) => ComponentInfo | undefined;
}

const lazyPlans = new WeakMap<Analysis, LazyPlan>();

function lazyPlan(a: Analysis): LazyPlan {
  let plan = lazyPlans.get(a);
  if (plan) return plan;
  plan = {
    services: new Map(a.components.map((c) => [c, overlayModules(c)])),
    of: (tag, fromFile) => a.componentForTag(tag, fromFile),
  };
  lazyPlans.set(a, plan);
  return plan;
}

/** Every element the browser may load on a wake, with the modules its overlay brings. */
function resumeElements(a: Analysis): ResumeElement[] {
  const lazy = lazyPlan(a);
  return a.components.map((c) => ({ tag: c.tag, file: c.cls.file, services: lazy.services.get(c)! }));
}

function resumeTablesOf(a: Analysis, events: (a: Analysis) => Map<string, boolean>, warn: (message: string) => void): BuildTables {
  // A host's script holds paths into the template that drew it, so the text of every module that defines an element is part
  // of the id: a template edited anywhere makes the hosts of the old build stale, which the browser then draws again.
  const sources = [...new Set(a.components.map((c) => c.cls.file))].map((f) => readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
  return resumeTables(
    resumeElements(a),
    a.components.map((c) => [c.cls.name, c.kind, c.tag, c.vmToken, c.props]),
    sources,
    [...events(a).keys()],
    [...events(a)].filter(([, prevented]) => prevented).map(([name]) => name),
    warn,
  );
}

/** The root, then the other elements index.html names: what the page loads itself. */
const pageElements = (a: Analysis): ComponentInfo[] => (a.root ? [a.root, ...a.pageElements] : []);

function registryModule(a: Analysis, lazy: LazyPlan | null = null): string {
  const lines = [`import { __ekRegistry } from ${JSON.stringify(INTERNAL)};`];
  // With lazy elements, only the elements the page names, the root first: templates load the elements they hold, and code that makes an element
  // imports its module, which defines it.
  const components = a.components
    .filter((c) => c.cls.exported && (!lazy || pageElements(a).includes(c)))
    .map((c, i) => {
      lines.push(`import { ${c.cls.name} as c${i} } from ${JSON.stringify(c.cls.file)};`);
      return `c${i}`;
    });
  // The root's services load with the entry: nothing else could be on screen before them.
  if (a.root) for (const file of overlayModules(a.root)) lines.push(`import ${JSON.stringify(file)};`);
  lines.push(`__ekRegistry({ components: [${components.join(", ")}] });`);
  return lines.join("\n");
}

/** Everything generated code depends on: the registry, the component metadata, the services. */
function wiringSignature(a: Analysis): string {
  return JSON.stringify({
    errors: a.errors,
    registry: registryModule(a),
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

/** The node of the checker's tree that is at the same place as `node` of the plugin's own parse. */
function typedNodeAt(typed: ts.SourceFile, node: ts.Node): ts.Node | undefined {
  const start = node.getStart();
  let found: ts.Node | undefined;
  const walk = (n: ts.Node) => {
    if (n.getStart(typed) === start && n.end === node.end) found = n;
    if (n.pos <= start && node.end <= n.end) ts.forEachChild(n, walk);
  };
  walk(typed);
  return found;
}

/** What the build knows to check the events bound on an element that declares some (`@pick=${fn}` in an `html` template, `on:pick={fn}` in JSX). */
interface EventCheck {
  /** The events the element with this tag declares, each as its `CustomEvent` type; null when it declares none. */
  declared(tag: string): { events: Record<string, ts.Type>; class: ts.ClassDeclaration } | null;
  /** The events of this name that any element of the project declares: the ones a descendant may send up through an
   * element that does not declare them (an event bubbles by default). */
  bubbled(name: string): ts.Type[];
  /** Whether the DOM has an event of this name: a declaring element still takes those. `at` is any element class. */
  native(name: string, at: ts.Node): boolean;
  /** Whether a handler expression accepts at least one of these events: a function whose first parameter takes it, an object
   * with a `handleEvent` that does, or anything whose type does not say (it is left to run). */
  accepts(handler: ts.Expression, events: ts.Type[]): boolean;
  /** Whether the project defines an element with this tag. */
  isProjectElement(tag: string): boolean;
  /** Whether the value has call signatures (a function, or a union with one): BLD-13. */
  isFunction(value: ts.Expression): boolean;
  /** Whether a handler that is a function can be called with an event, in every overload: a method of the ViewModel
   * declares no parameter at all; any other takes at most the event, its first parameter an event, a kind of one, a
   * shape the bound event satisfies, or anything. Anything that is not a function, or not typed, passes: BLD-15. */
  takesEvent(handler: ts.Expression, event: string, declared?: ts.Type): boolean;
}

/** Whether an expression is a function written in place, or a conditional or a logical expression that can be one. */
function writesClosure(e: ts.Expression): boolean {
  e = unwrap(e);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true;
  if (ts.isConditionalExpression(e)) return writesClosure(e.whenTrue) || writesClosure(e.whenFalse);
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken)
      return writesClosure(e.left) || writesClosure(e.right);
  }
  return false;
}

function eventCheck(p: Project, a: Analysis, typed: ts.SourceFile, code: string): EventCheck {
  const checker = () => p.program().getTypeChecker();
  /** The names of `HTMLElementEventMap`, whatever an element class does to `addEventListener`. */
  const nativeNames = (at: ts.Node) => {
    const c = checker();
    const map = c.getSymbolsInScope(at, ts.SymbolFlags.Interface).find((s) => s.name === "HTMLElementEventMap");
    return map
      ? c
          .getDeclaredTypeOfSymbol(map)
          .getProperties()
          .map((prop) => prop.name)
      : [];
  };
  const voidLike = (t: ts.Type) => !!(t.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Null));
  return {
    declared: (tag) => {
      const found = a.componentForTag(tag, typed.fileName);
      return found && Object.keys(found.events).length ? { events: found.events, class: found.cls.node } : null;
    },
    bubbled: (name) => a.components.flatMap((c) => (Object.hasOwn(c.events, name) ? [c.events[name]] : [])),
    native: (name, at) => nativeNames(at).includes(name),
    isProjectElement: (tag) => !!a.componentForTag(tag, typed.fileName),
    isFunction: (value) => {
      const at = typed.text === code ? typedNodeAt(typed, value) : undefined;
      if (!at) return false;
      const type = checker().getNonNullableType(checker().getTypeAtLocation(at));
      return (type.isUnion() ? type.types : [type]).some((t) => t.getCallSignatures().length > 0);
    },
    takesEvent: (handler, eventName, declaredType) => {
      const at = typed.text === code ? typedNodeAt(typed, handler) : undefined;
      if (!at) return true;
      const c = checker();
      const type = c.getNonNullableType(c.getTypeAtLocation(at));
      const signatures = type.getCallSignatures();
      if (!signatures.length) return true;
      // A ViewModel is read, never handed an event: its method declares nothing (the view unpacks the event).
      const read = unwrap(at as ts.Expression) as ts.PropertyAccessExpression | ts.ElementAccessExpression;
      const owner = c.getNonNullableType(c.getTypeAtLocation(read.expression));
      if ((owner.isUnionOrIntersection() ? owner.types : [owner]).some((t) => /ViewModel(<.*>)?$/.test(c.typeToString(t))))
        return signatures.every((sig) => sig.parameters.length === 0);
      // The event the listener is given: the DOM's own for a native name, else any Event.
      const interfaces = (name: string) =>
        c
          .getSymbolsInScope(at, ts.SymbolFlags.Interface)
          .find(
            (s) => s.name === name && s.declarations?.some((d) => /[\\/]typescript[\\/]lib[\\/]lib\./.test(d.getSourceFile().fileName)),
          );
      const map = interfaces("HTMLElementEventMap");
      const native = !declaredType && map && c.getPropertyOfType(c.getDeclaredTypeOfSymbol(map), eventName);
      const event = interfaces("Event");
      const eventType = declaredType ?? (native ? c.getTypeOfSymbolAtLocation(native, at) : event && c.getDeclaredTypeOfSymbol(event));
      return signatures.every((sig) => {
        const [first] = sig.parameters;
        if (!first) return true;
        if ((first.valueDeclaration as ts.ParameterDeclaration | undefined)?.dotDotDotToken) return true;
        // The event is the only argument: a second one a call must give makes it uncallable.
        if (
          sig.parameters.slice(1).some((p) => {
            const d = p.valueDeclaration as ts.ParameterDeclaration;
            return !d.questionToken && !d.initializer && !d.dotDotDotToken;
          })
        )
          return false;
        const param = c.getTypeOfSymbolAtLocation(first, at);
        return (
          !!(param.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) ||
          isEventType(c, param) ||
          // A custom event has no map entry: a shape written in place ({ detail: string }) asks for part of it.
          (!native &&
            !declaredType &&
            !!(
              param.flags & ts.TypeFlags.Object && (param as ts.ObjectType).objectFlags & (ts.ObjectFlags.Anonymous | ts.ObjectFlags.Mapped)
            )) ||
          (!!eventType && c.isTypeAssignableTo(eventType, param))
        );
      });
    },
    accepts: (handler, events) => {
      // Another plugin changed the file first: the checker's tree is not this one, and the handler is left to run.
      const at = typed.text === code ? typedNodeAt(typed, handler) : undefined;
      if (!at) return true;
      const c = checker();
      const type = c.getNonNullableType(c.getTypeAtLocation(at));
      const detailOf = (t: ts.Type) => {
        const detail = t.getProperty("detail");
        return detail && c.getTypeOfSymbolAtLocation(detail, at);
      };
      const takes = (fn: ts.Type, event: ts.Type): boolean => {
        const signatures = fn.getCallSignatures();
        if (!signatures.length) return true;
        return signatures.some((sig) => {
          const [first] = sig.parameters;
          if (!first) return true;
          // A union's signatures have parameters with no declaration; a rest parameter takes anything.
          if ((first.valueDeclaration as ts.ParameterDeclaration | undefined)?.dotDotDotToken) return true;
          const param = c.getTypeOfSymbolAtLocation(first, at);
          // A type parameter is whatever it is called with; a narrower event type (`CustomEvent<string> & { currentTarget }`)
          // is one the declared event is a kind of, in the other direction; an event with no detail has `null` for it, which
          // a handler may write as `undefined` or `void`.
          const noDetail = detailOf(event);
          const paramDetail = detailOf(param);
          return (
            !!(param.flags & ts.TypeFlags.TypeParameter) ||
            c.isTypeAssignableTo(event, param) ||
            c.isTypeAssignableTo(param, event) ||
            (!!noDetail && !!paramDetail && noDetail.flags & ts.TypeFlags.Null && voidLike(paramDetail))
          );
        });
      };
      const handleEvent = type.getProperty("handleEvent");
      const fn = handleEvent ? c.getTypeOfSymbolAtLocation(handleEvent, at) : type;
      return events.some((event) => takes(fn, event));
    },
  };
}

/** What lowering `bind` needs: the checker's view of a path, and the props and events of the project's elements. */
function bindEnv(p: Project, a: Analysis, typed: ts.SourceFile, code: string): BindEnv {
  return {
    typed: (e) => {
      const node = typed.text === code ? typedNodeAt(typed, e) : undefined;
      return node ? { checker: p.program().getTypeChecker(), node: node as ts.Expression } : null;
    },
    component: (tag) => {
      const found = a.componentForTag(tag, typed.fileName);
      return found ? { propTypes: found.propTypes, events: found.events } : null;
    },
  };
}

/** The components JSX tags name, found by the type checker: the class a tag expression is, whatever it was imported as. */
function jsxContext(p: Project, a: Analysis, typed: ts.SourceFile, code: string): JsxContext {
  const propsOf = (c: ComponentInfo) => new Set(Object.keys(c.props));
  const typedAt = (node: ts.Node) => typedNodeAt(typed, node);
  const used = new Set<string>();
  return {
    used,
    declared: (tag) => {
      const c = a.componentForTag(tag, typed.fileName);
      return c ? propsOf(c) : null;
    },
    component: (name) => {
      const id = ts.isPropertyAccessExpression(name) ? name.name : name;
      let found: ComponentInfo | undefined;
      if (!ts.isIdentifier(id)) return null;
      if (typed.text === code) {
        const checker = p.program().getTypeChecker();
        const at = typedAt(id);
        let symbol = at && checker.getSymbolAtLocation(at);
        if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
        const decl = symbol?.declarations?.find(ts.isClassDeclaration);
        const info = decl?.name && a.byFileAndName.get(`${filePath(decl.getSourceFile().fileName)}#${decl.name.text}`);
        found = info ? a.componentsByClass.get(info) : undefined;
      } else {
        // Another plugin changed the file first, so the checker's tree is not this one: the class of that name, if one.
        const named = a.components.filter((c) => c.cls.name === id.text);
        found = named.length === 1 ? named[0] : undefined;
      }
      if (found) used.add(name.getText());
      return found ? { tag: found.tag, props: propsOf(found) } : null;
    },
  };
}

/** What compiling a template needs of the project beyond the tree: the components JSX tags name. */
interface TemplateEnv {
  lazy: LazyPlan | null;
  imported: Set<string>;
  jsx: JsxContext | null;
  /** Checks what is bound to the events of the elements an `html` template or JSX draws. */
  events: EventCheck;
  /** What lowering `bind` asks of the project. */
  binds: BindEnv;
  /** The severity of each check of handlers and props. */
  checks: Checks;
  /** Where the findings of the checks set to warn go. */
  warnings: string[];
  /** Collects the name of each event a template binds on a tag (`@click`, and `@document:click` as `click`), `bind`'s own included, with whether any is `.prevent`. */
  seen?: Map<string, boolean>;
}

function compileTemplates(source: ts.SourceFile, file: string, edits: Edit[], helpers: Set<string>, env: TemplateEnv): string | undefined {
  const { lazy, imported } = env;
  const local = new Set<string>();
  for (const st of source.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== "@earkeep/framework")
      continue;
    const named = st.importClause?.namedBindings;
    if (named && ts.isNamedImports(named) && !st.importClause!.isTypeOnly) {
      for (const el of named.elements) if ((el.propertyName ?? el.name).text === "html") local.add(el.name.text);
    }
  }
  const jsx = env.jsx && source.languageVariant === ts.LanguageVariant.JSX ? env.jsx : null;
  if (!local.size && !jsx) return;
  const hoisted: string[] = [];
  let error: string | undefined;
  const fail = (e: unknown, node: ts.Node) => {
    if (!(e instanceof ScanError) && !(e instanceof JsxError)) throw e;
    const at = e instanceof JsxNodeError ? e.node : node;
    const { line, character } = source.getLineAndCharacterOfPosition(at.getStart());
    error ??= `${e.message}\n  at ${file}:${line + 1}:${character + 1}`;
  };
  /** Hoists the template the strings make and rewrites `node` into a call with its values. `gaps` are the stretches of
   * the node between its values (the markup around them), which become the commas of the array: one more than there
   * are values, or the whole node when there are none. */
  const emit = (node: ts.Node, strings: string[], expressions: ts.Expression[], gaps: [number, number][]) => {
    let planned;
    try {
      planned = planMarkup(scan(strings));
    } catch (e) {
      return fail(e, node);
    }
    /** Reports a finding of a check as its severity says: an error stops the template, a warning is kept. */
    const finding = (check: keyof Checks, message: string, node: ts.Node): boolean => {
      const severity = env.checks[check];
      if (severity === "off") return false;
      if (severity === "error") {
        fail(new ScanError(message), node);
        return true;
      }
      const { line, character } = source.getLineAndCharacterOfPosition(node.getStart());
      env.warnings.push(`${message}\n  at ${file}:${line + 1}:${character + 1}`);
      return false;
    };
    // What is bound to an event of an element that declares events must be one it declares, taking its CustomEvent, in an
    // `html` template and in JSX alike (the type checker cannot tell a misspelt `on:name` from a descendant's event).
    for (const [i, part] of planned.parts.entries()) {
      const name = part[3];
      if (typeof name !== "string" || name[0] !== "@" || name.includes(":") || part[4]?.length !== 2) continue;
      const tag = planned.tags[i];
      const declared = env.events.declared(tag);
      const type = splitModifiers(name).name.slice(1);
      if (!declared) continue;
      let types = type in declared.events ? [declared.events[type]] : [];
      if (!types.length) {
        if (env.events.native(type, declared.class)) continue;
        // Not this element's own: an event of a descendant that bubbles up, if some element declares it.
        types = env.events.bubbled(type);
        if (!types.length) {
          const names = Object.keys(declared.events).join(", ");
          return fail(
            new ScanError(
              `<${tag}> emits no "${type}": the events it declares are ${names}. No element of the project declares it either.`,
            ),
            expressions[part[1]],
          );
        }
      }
      if (!env.events.accepts(expressions[part[1]], types)) {
        return fail(
          new ScanError(
            `The handler of @${type} on <${tag}> does not take the CustomEvent declared for it: its first parameter must accept it.`,
          ),
          expressions[part[1]],
        );
      }
    }
    // How handlers and props are written: functions only as event handlers (BLD-13), by path (BLD-14), taking no event of
    // their own (BLD-15).
    for (const [i, part] of planned.parts.entries()) {
      const name = part[3];
      if (typeof name === "string" && part[4]?.length === 2) {
        const value = expressions[part[1]];
        const tagName = planned.tags[i];
        if (name[0] === "." && env.events.isProjectElement(tagName) && env.events.isFunction(value)) {
          if (
            finding(
              "functionProps",
              `<${tagName} ${name}=\u2026> is given a function. A prop carries data: the element sends an event for what happened, and the parent binds a handler to it with @event (BLD-13).`,
              value,
            )
          )
            return;
        } else if (name[0] === "@") {
          if (writesClosure(value)) {
            if (
              finding(
                "closureHandlers",
                `${name}=\u2026 is given a function written in the template. Pass a method by its path (@click=\${this.save} or \${vm.save}): the markup shows which method runs, and the listener keeps its identity (BLD-14).`,
                value,
              )
            )
              return;
          } else if (
            !name.includes(":") &&
            boundHandler(value, source) &&
            !env.events.takesEvent(value, name.slice(1).split(".")[0], env.events.declared(tagName)?.events[name.slice(1).split(".")[0]])
          ) {
            if (
              finding(
                "eventFreeHandlers",
                `${value.getText()} is bound to ${name} but declares a parameter an event cannot be passed as, and the event arrives as its first argument. Pass a method that declares none, or a view method that reads the event and calls it with values (BLD-15).`,
                value,
              )
            )
              return;
          }
        }
      }
    }
    const name = `__ekT${hoisted.length}`;
    // The values bound to an event: a method read off an object is called on that object (bind.ts).
    const events = new Set(planned.parts.filter((p) => typeof p[3] === "string" && p[3][0] === "@" && p[4]?.length === 2).map((p) => p[1]));
    const bound = expressions.map((e, i) => (events.has(i) ? boundHandler(e, source) : null));
    // `bind` becomes the parts and the values an author would have written by hand, in place of its own.
    let binds;
    try {
      binds = lowerBinds(planned, expressions, source, env.binds);
    } catch (e) {
      return fail(e, node);
    }
    // The events the build's bootstrap has to listen for (BLD-18): a listener of the document or the window is heard on the document and the window.
    if (env.seen)
      for (const part of planned.parts) {
        const key = part[3];
        if (typeof key !== "string" || key[0] !== "@" || part[4]?.length !== 2) continue;
        const { name, mods } = splitModifiers(key);
        const type = name.slice(1).replace(/^(document|window):/, "");
        env.seen.set(type, env.seen.get(type) === true || mods.includes("prevent"));
      }
    const thunks = expressions.map((e, i) => (bound[i] || readsNothing(e) ? 0 : 1));
    // One flag for each value the template takes, a bind's several among them.
    const flags = expressions.flatMap((_, i): number[] => binds?.get(i)?.map((v) => (v.lazy ? 1 : 0)) ?? [thunks[i]]);
    // With lazy elements: a loader for each element of another module the template holds.
    const loaders = lazy
      ? [...new Set([...planned.html.matchAll(/<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g)].map((m) => m[1]))]
          // Not an element of this module, nor of one it imports for good: that one is loaded with it, and a
          // loader would split nothing off.
          .filter(
            (tag) =>
              !!lazy.of(tag, file) &&
              filePath(lazy.of(tag, file)!.cls.file) !== filePath(file) &&
              !imported.has(filePath(lazy.of(tag, file)!.cls.file)),
          )
          .map((tag) => {
            const target = lazy.of(tag, file)!;
            const load = `import(${JSON.stringify(target.cls.file)})`;
            // The element's services start loading with it; a failure is the overlay's to report, not this loader's.
            const services = lazy.services.get(target)!.map((f) => `import(${JSON.stringify(f)}).catch(() => {})`);
            return `${JSON.stringify(tag)}: () => ${services.length ? `Promise.all([${load}, ${services.join(", ")}]).then(([m]) => m)` : load}`;
          })
      : [];
    const lazyArg = flags.some(Boolean) ? JSON.stringify(flags) : "undefined";
    hoisted.push(
      `const ${name} = __ekCompiled(${JSON.stringify(planned.html)}, ${JSON.stringify(planned.parts)}, ${planned.single}${loaders.length ? `, ${lazyArg}, { ${loaders.join(", ")} }` : flags.some(Boolean) ? `, ${lazyArg}` : ""});`,
    );
    helpers.add("__ekCompiled");
    helpers.add("__ekHtml");
    if (!expressions.length) {
      edits.push({ pos: gaps[0][0], end: gaps[0][1], text: `__ekHtml(${name}, [])` });
      return;
    }
    gaps.forEach(([pos, end], i) => {
      const last = i === expressions.length;
      edits.push({ pos, end, text: i === 0 ? `__ekHtml(${name}, [` : last ? "])" : ", " });
      if (last) return;
      const e = expressions[i];
      const handler = bound[i];
      const lowered = binds?.get(i);
      if (lowered) {
        edits.push({ pos: e.getStart(), end: e.end, text: lowered.map((v) => v.code).join(", ") });
        return;
      }
      if (handler) {
        // The method, read as the event arrives, called on its object.
        edits.push({
          pos: e.getStart(),
          end: e.end,
          text: `(...__a) => __ekCall(${handler.handler}, ${handler.receiver}, __a)`,
        });
        helpers.add("__ekCall");
      } else if (thunks[i]) {
        // A thunk: the part evaluates it in its own reactive scope.
        edits.push({ pos: e.getStart(), text: "() => (" });
        edits.push({ pos: e.end, text: ")" });
      }
      visit(e);
    });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && local.has(node.tag.text) && !node.typeArguments) {
      const tpl = node.template;
      const plain = ts.isNoSubstitutionTemplateLiteral(tpl);
      const strings = plain ? [tpl.text] : [tpl.head.text, ...tpl.templateSpans.map((s) => s.literal.text)];
      const expressions = plain ? [] : tpl.templateSpans.map((span) => span.expression);
      const gaps: [number, number][] = plain
        ? [[node.getStart(), node.end]]
        : [[node.getStart(), tpl.head.end], ...tpl.templateSpans.map((span): [number, number] => [span.expression.end, span.literal.end])];
      return emit(node, strings, expressions, gaps);
    }
    if (jsx && isJsx(node)) {
      let lowered;
      try {
        lowered = lowerJsx(node, jsx);
      } catch (e) {
        return fail(e, node);
      }
      const { strings, expressions } = lowered;
      const gaps: [number, number][] = expressions.length
        ? [
            [node.getStart(), expressions[0].getStart()],
            ...expressions.map((e, i): [number, number] => [e.end, i + 1 < expressions.length ? expressions[i + 1].getStart() : node.end]),
          ]
        : [[node.getStart(), node.end]];
      return emit(node, strings, expressions, gaps);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (hoisted.length) edits.push({ pos: 0, text: hoisted.join("\n") + "\n" });
  // The classes JSX tags named are no longer named in the code, and an import nothing names is dropped (unless
  // `verbatimModuleSyntax`), with the element's module: the module must still load, to define its element.
  if (jsx?.used.size) edits.push({ pos: source.end, text: `\nvoid [${[...jsx.used].join(", ")}];\n` });
  return error;
}

function transformSource(
  p: Project,
  a: Analysis,
  file: string,
  code: string,
  inSources: boolean,
  options: { compileTemplates: boolean; hot: boolean; lazy: LazyPlan | null; checks: Checks; seen?: Map<string, boolean> },
): { code: string; error?: string; warnings: string[] } {
  const warnings: string[] = [];
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const edits: Edit[] = [];
  const helpers = new Set<string>();
  const instrumented = new Set<string>();
  const program = p.program();
  // In the program: a file of the sources, or one transform() added to it.
  const typed = program.getSourceFile(filePath(file))!;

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
        const view = p.analysis().viewKey(component);
        const meta = {
          kind: component.kind,
          tag: component.tag,
          ...(view === component.tag ? {} : { view }),
          token: component.vmToken,
          props: component.props,
        };
        edits.push({ pos: node.end, text: `\n${name} = __ekComponent(${name}, ${JSON.stringify(meta)}${readonlyArg});` });
        if (overlay) edits.push({ pos: node.end, text: overlay.before });
      } else if (!isComponent) {
        helpers.add("__ekObservable");
        edits.push({ pos: node.end, text: `\n${name} = __ekObservable(${name}, ${JSON.stringify(info.token)}${readonlyArg});` });
      }
    };
    visit(source);
    eraseContainerImport(source, edits);
    const markers = fnMarkers(a, file);
    if (markers) {
      helpers.add("__ekFn");
      edits.push({ pos: code.length, text: markers });
    }
  }

  // fake<T>(value) → fake<T>("token", value)
  // provide<T>(host, instance) → provide<T>(host, "token", instance)
  let error: string | undefined;
  {
    const typeCalls = (node: ts.Node) => {
      const name = ts.isCallExpression(node) && ts.isIdentifier(node.expression) ? p.frameworkName(node.expression) : null;
      if (ts.isCallExpression(node) && node.typeArguments?.length && (name === "fake" || name === "provide")) {
        const spec = p.typeSpec(node.typeArguments[0]);
        if (spec.kind !== "token") {
          error = `${node.expression.getText()}<${node.typeArguments[0].getText()}>() in ${file}: the type argument must be a named interface or class.`;
        } else if (name === "provide") {
          // The host comes first.
          edits.push({ pos: node.arguments[0].end, text: `, ${JSON.stringify(spec.token)}` });
        } else edits.push({ pos: node.arguments.pos, text: `${JSON.stringify(spec.token)}, ` });
      }
      ts.forEachChild(node, typeCalls);
    };
    if (typed.text === code) typeCalls(typed);
  }

  function isComponentChain(info: ClassInfo): boolean {
    for (let c: ClassInfo | undefined = info; c; c = c.base) if (c.frameworkBase) return true;
    return false;
  }

  if (inSources && options.compileTemplates)
    error ??= compileTemplates(source, file, edits, helpers, {
      lazy: options.lazy,
      imported: options.lazy ? importedHere(source, file, program.getCompilerOptions()) : new Set(),
      jsx: file.endsWith(".tsx") ? jsxContext(p, a, typed, code) : null,
      events: eventCheck(p, a, typed, code),
      binds: bindEnv(p, a, typed, code),
      checks: options.checks,
      warnings,
      seen: options.seen,
    });
  const swappable = hotSwappable(source, instrumented);
  if (inSources && options.hot && swappable) {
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
  return { code: out, error, warnings };
}
