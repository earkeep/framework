/** The `earkeep-ssr` command, for Node and Bun. */
import "./install.ts";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { createRenderer, type RendererOptions } from "./render.ts";
import { createHandler } from "./handler.ts";
import { prerender, readResumeBuild, serve } from "./node.ts";

const USAGE = `Usage:
  earkeep-ssr render --entry <module> --client <dir> --upstream <url> [--listen [host]:port] [--allow-host <host>]... [--timeout <ms>]
      A reverse proxy that renders the upstream server's HTML pages.
  earkeep-ssr prerender <route>... --entry <module> [--out dist] [--upstream <url>] [--allow-host <host>]... [--timeout <ms>]
      Render routes of a built site into HTML files.

<module> is the app built for the server (vite build --ssr): it imports the elements the pages start with,
and may export setup(page), which runs in each render before the page's elements upgrade.
<dir> is the client build (vite build): the pages are made resumable from the earkeep-resume.json at its root.
prerender reads it from the folder it writes to (--out).`;

export interface Args {
  positional: string[];
  flags: Map<string, string[]>;
}

export function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    let name = arg.slice(2);
    let value: string;
    const eq = name.indexOf("=");
    if (eq >= 0) {
      value = name.slice(eq + 1);
      name = name.slice(0, eq);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      value = argv[++i];
    } else {
      value = "true";
    }
    flags.set(name, [...(flags.get(name) ?? []), value]);
  }
  return { positional, flags };
}

const one = (args: Args, name: string): string | undefined => args.flags.get(name)?.at(-1);

/** Load the app's server module and the renderer options it and the flags give. */
async function rendererOptions(args: Args, command: string, client: string | undefined): Promise<RendererOptions> {
  const entry = one(args, "entry");
  if (!entry) throw new Error(`earkeep-ssr ${command} needs --entry.\n\n${USAGE}`);
  if (!client) throw new Error(`earkeep-ssr ${command} needs --client.\n\n${USAGE}`);
  const app = (await import(pathToFileURL(resolve(entry)).href)) as { setup?: RendererOptions["setup"] };
  const timeout = one(args, "timeout");
  return {
    allowHosts: args.flags.get("allow-host") ?? [],
    timeout: timeout ? Number(timeout) : undefined,
    setup: app.setup,
    build: readResumeBuild(client),
  };
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);
  const log = (m: string) => console.error(m);
  switch (command) {
    case "render": {
      const upstream = one(args, "upstream");
      if (!upstream) throw new Error(`earkeep-ssr render needs --upstream.\n\n${USAGE}`);
      const renderer = createRenderer(await rendererOptions(args, command, one(args, "client")));
      const listen = one(args, "listen") ?? ":8080";
      const colon = listen.lastIndexOf(":");
      const host = (colon >= 0 && listen.slice(0, colon)) || "0.0.0.0";
      const port = colon >= 0 ? listen.slice(colon + 1) : listen;
      const server = serve(createHandler({ renderer, upstream, log }), (e) => log(`earkeep-ssr: ${(e as Error).message}`));
      await new Promise<void>((r) => server.listen(Number(port), host, r));
      log(`earkeep-ssr: listening on ${host}:${port}, rendering pages from ${upstream}`);
      const stop = () => server.close(() => process.exit(0));
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      // Serve until a signal ends the process.
      return new Promise<number>(() => {});
    }
    case "prerender": {
      if (!args.positional.length) throw new Error(`earkeep-ssr prerender needs at least one route.\n\n${USAGE}`);
      const out = one(args, "out") ?? "dist";
      const renderer = createRenderer(await rendererOptions(args, command, out));
      const { failed } = await prerender({
        routes: args.positional,
        out,
        upstream: one(args, "upstream"),
        renderer,
        log,
      });
      return failed.length ? 1 : 0;
    }
    case undefined:
    case "help":
    case "--help":
      console.log(USAGE);
      return 0;
    default:
      throw new Error(`Unknown command ${command}.\n\n${USAGE}`);
  }
}
