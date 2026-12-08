/** The dev server's side of the graph page: the page, the graph as JSON, and the virtual module the page loads. */
import { relative, sep } from "node:path";
import type { ViteDevServer } from "vite";
import type { Analysis } from "./analyze.ts";
import { collapseViewModels } from "../graph.ts";
import { buildGraph } from "./graph.ts";
import { storyLinks, type StoryRef } from "./graph_stories.ts";

/** Sent to the graph page when a source file changes: it fetches the graph again. */
export const GRAPH_EVENT = "earkeep:graph";
export const GRAPH_MODULE = "virtual:earkeep/graph";
export const RESOLVED_GRAPH_MODULE = "\0earkeep:graph";

export interface GraphRoute {
  route: string;
  /** The gallery's route, when the gallery is on: the graph page links to it, and it to the graph. */
  gallery: string | null;
  /** A CSS module the page loads after its own style: the host's way to restyle it. */
  stylesheet: string | null;
  /** The apps the page groups the boxes by (each by its root view). */
  apps: { name: string; root: string }[];
  /** Where the stories are (a glob under the root) and the address each opens at; null when the graph does not link them. */
  stories?: { files?: string; url: (story: StoryRef) => string | null } | null;
}

/** What the graph page runs. */
export function graphModule({ route, gallery, stylesheet, apps }: GraphRoute): string {
  return [
    `import { startGraph } from "@earkeep/framework/graph_ui";`,
    ...(stylesheet ? [`import ${JSON.stringify(stylesheet)};`] : []),
    `startGraph(${JSON.stringify({ data: `${route}/data.json`, gallery, apps })});`,
  ].join("\n");
}

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Graph</title>
<style>html, body { margin: 0; }</style>
</head>
<body>
<script type="module">import "${GRAPH_MODULE}";</script>
</body>
</html>`;

/** How the graph page finds the stories that draw an element and where each opens: what the host set under
 * `graph.stories`, else the stories the gallery imports and the gallery's `?story=` (which shows only the stories of a
 * module that names a component). Null (no links) without a gallery or a `url`. */
export function graphStories(
  given: { files?: string; url?: (story: StoryRef) => string | null } | undefined,
  gallery: string | null,
): GraphRoute["stories"] {
  const open =
    given?.url ??
    (gallery === null ? null : (s: StoryRef) => (s.component ? `${gallery}?story=${encodeURIComponent(`${s.title}/${s.name}`)}` : null));
  return open && { files: given?.files, url: open };
}

/** The graph, with the stories that draw each view and element when the host links them. */
export function graphData(
  a: Analysis,
  rel: (file: string) => string,
  root: string,
  stories: GraphRoute["stories"] = null,
  packageOf?: (token: string) => string | null,
) {
  const links =
    stories &&
    storyLinks(
      root,
      stories.files ?? a.stories.map((s) => s.file),
      stories.url,
      a.components.map((c) => ({ token: c.cls.token, tag: c.tag, name: c.cls.name, file: c.cls.file })),
    );
  return collapseViewModels(buildGraph(a, rel, root, links ?? undefined, packageOf));
}

export function serveGraph(
  server: ViteDevServer,
  { route, stories }: GraphRoute,
  analysis: () => Analysis,
  root: string,
  packageOf?: (token: string) => string | null,
) {
  server.middlewares.use(async (req, res, next) => {
    // Connect hands every middleware a request with its URL.
    const path = new URL(req.url!, "http://localhost").pathname;
    const isPage = path === route || path === `${route}/`;
    if (!isPage && path !== `${route}/data.json`) return next();
    try {
      const rel = (file: string) => relative(root, file).split(sep).join("/");
      // Built before anything is sent: a file half way through an edit can make the analysis throw.
      const body = isPage
        ? await server.transformIndexHtml(req.url!, page)
        : JSON.stringify(graphData(analysis(), rel, root, stories, packageOf));
      res.setHeader("content-type", isPage ? "text/html; charset=utf-8" : "application/json");
      res.setHeader("cache-control", "no-store");
      res.end(body);
    } catch (e) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: (e as Error).message }));
    }
  });
}
