/** The `earkeep` command. */
/** Server rendering is src/ssr's: its `earkeep-ssr render` and `earkeep-ssr prerender` (bin/earkeep_ssr.js). */

const USAGE = `Usage:
  earkeep screenshot <title>/<story> [--out <file.png>] [--<pick> <value>]... [--width <px>] [--root <dir>]
      Render one gallery story headlessly into a PNG.
      Opens a tab in a shared headless Chrome that keeps running in the background (local port 9341) and exits
      after 15 minutes without a caller.
  earkeep needs [--root <dir>]
      Print each view's derived Needs as the @container<Provides, Needs>() that matches it, with the reason for each.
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

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);
  switch (command) {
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
    case "needs": {
      const { needs } = await import("./server/needs.ts");
      console.log(await needs(one(args, "root") ?? process.cwd()));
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
