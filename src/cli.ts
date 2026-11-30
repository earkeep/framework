/** The `earkeep` command. */
import { createRenderer, type BrowserName } from "./server/renderer.ts";
import { createRenderProxy } from "./server/proxy.ts";
import { prerender } from "./server/prerender.ts";

const USAGE = `Usage:
  earkeep render --upstream <url> [--listen [host]:port] [--allow-host <host>]... [--browser lightpanda|chrome] [--timeout <ms>]
      A reverse proxy that renders the upstream server's HTML pages.
  earkeep prerender <route>... [--out dist] [--upstream <url>] [--allow-host <host>]... [--browser lightpanda|chrome]
      Render routes of a built site into HTML files.
  earkeep screenshot <title>/<story> [--out <file.png>] [--<pick> <value>]... [--width <px>] [--root <dir>]
      Render one gallery story headlessly into a PNG.
  earkeep skill [--dir <dir>]
      Install the agent skill for gallery annotations (default .claude/skills).`;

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

function rendererOptions(args: Args) {
  const browser = (one(args, "browser") ?? "lightpanda") as BrowserName;
  if (browser !== "lightpanda" && browser !== "chrome") throw new Error(`--browser must be lightpanda or chrome, not ${browser}`);
  const timeout = one(args, "timeout");
  return { browser, allowHosts: args.flags.get("allow-host") ?? [], timeout: timeout ? Number(timeout) : undefined };
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);
  const log = (m: string) => console.error(m);
  switch (command) {
    case "render": {
      const upstream = one(args, "upstream");
      if (!upstream) throw new Error(`earkeep render needs --upstream.\n\n${USAGE}`);
      const listen = one(args, "listen") ?? ":8080";
      const [host, port] = listen.includes(":")
        ? [listen.slice(0, listen.lastIndexOf(":")) || "0.0.0.0", listen.slice(listen.lastIndexOf(":") + 1)]
        : ["0.0.0.0", listen];
      const renderer = await createRenderer(rendererOptions(args));
      const server = createRenderProxy({ upstream, renderer, log });
      await new Promise<void>((r) => server.listen(Number(port), host, r));
      log(`earkeep render: listening on ${host}:${port}, rendering pages from ${upstream}`);
      const stop = () => {
        server.close();
        void renderer.close().then(() => process.exit(0));
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      // Serve until a signal ends the process.
      return new Promise<number>(() => {});
    }
    case "prerender": {
      if (!args.positional.length) throw new Error(`earkeep prerender needs at least one route.\n\n${USAGE}`);
      const renderer = await createRenderer(rendererOptions(args));
      try {
        const { failed } = await prerender({
          routes: args.positional,
          out: one(args, "out") ?? "dist",
          upstream: one(args, "upstream"),
          renderer,
          log,
        });
        return failed.length ? 1 : 0;
      } finally {
        await renderer.close();
      }
    }
    case "screenshot": {
      const { screenshot } = await import("./server/screenshot.ts");
      const story = args.positional[0];
      if (!story) throw new Error(`earkeep screenshot needs <title>/<story>.\n\n${USAGE}`);
      const picks: Record<string, string> = {};
      for (const [k, v] of args.flags) if (!["out", "width", "root", "height"].includes(k)) picks[k] = v.at(-1)!;
      const file = await screenshot({
        story,
        picks,
        out: one(args, "out"),
        width: Number(one(args, "width") ?? 0) || undefined,
        root: one(args, "root") ?? process.cwd(),
      });
      console.log(file);
      return 0;
    }
    case "skill": {
      const { installSkill } = await import("./server/skill.ts");
      console.log(installSkill(one(args, "dir") ?? ".claude/skills"));
      return 0;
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
