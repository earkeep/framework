/** Annotations from the gallery, one Markdown file each in `.earkeep/`. Deleting a file resolves it. */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { filePath } from "./paths.ts";
import { randomBytes } from "node:crypto";

export interface AnnotationInput {
  canvas: string;
  story: string;
  file: string;
  target: { steps: (number | "s")[]; point: { x: number; y: number } };
  shownAs: Record<string, string>;
  component: string[];
  element: string;
  path: string;
  text: string;
  proposedText?: string;
  feedback: string;
}

export type Annotation = AnnotationInput & { id: string; created: string };

const META = /^<!-- earkeep:annotation\n([\s\S]*?)\n-->/;

export function newId(): string {
  return randomBytes(4)
    .toString("base64url")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase()
    .slice(0, 6)
    .padEnd(6, "0");
}

const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;

/** The Markdown file: a metadata comment for the canvas, then the same in prose for an agent. */
export function formatAnnotation(a: Annotation): string {
  const shownAs =
    Object.entries(a.shownAs)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ") || "default";
  const [inner, ...outer] = a.component;
  const lines = [
    `<!-- earkeep:annotation\n${JSON.stringify(a).replace(/-->/g, "--\\u003e")}\n-->`,
    "",
    `## ${inner ? `${code(inner)} › ` : ""}${code(a.element)}`,
    "",
    `**Canvas:** ${a.canvas}`,
    `**Story:** ${code(a.story)} in ${code(a.file)}`,
    `**Shown as:** ${shownAs}`,
    ...(inner ? [`**Component:** ${code(inner)}${outer.length ? ` in ${outer.map(code).join(" in ")}` : ""}`] : []),
    `**Element:** ${code(a.element)}`,
    `**Path:** ${code(a.path)}`,
    ...(a.text ? [`**Text:** "${a.text}"`] : []),
    ...(a.proposedText !== undefined ? [`**Proposed text:** "${a.proposedText}"`] : []),
    "",
    "**Feedback:**",
    "",
    a.feedback || "(none)",
    "",
  ];
  return lines.join("\n");
}

export function parseAnnotation(text: string): Annotation | null {
  const match = META.exec(text);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

/** A path with its symlinks resolved as far as it exists, the rest (a folder not made yet, a file just deleted) kept. */
function realPath(path: string): string {
  let rest = "";
  let base = path;
  while (base !== dirname(base) && !existsSync(base)) {
    rest = join(basename(base), rest);
    base = dirname(base);
  }
  return join(realpathSync(base), rest);
}

export class AnnotationStore {
  readonly dir: string;
  readonly root: string;

  constructor(root: string, dir: string) {
    this.root = root;
    this.dir = join(root, dir);
  }

  list(): Annotation[] {
    if (!existsSync(this.dir)) return [];
    const out: Annotation[] = [];
    for (const name of readdirSync(this.dir).sort()) {
      if (!name.endsWith(".md")) continue;
      const a = parseAnnotation(readFileSync(join(this.dir, name), "utf8"));
      if (a) out.push({ ...a, id: name.slice(0, -3) });
    }
    return out.sort((x, y) => x.created.localeCompare(y.created));
  }

  add(input: AnnotationInput): Annotation {
    mkdirSync(this.dir, { recursive: true });
    let id = newId();
    while (existsSync(join(this.dir, `${id}.md`))) id = newId();
    const file = input.file.startsWith("/") ? relative(this.root, input.file) : input.file;
    const annotation: Annotation = { id, ...input, file, created: new Date().toISOString() };
    writeFileSync(join(this.dir, `${id}.md`), formatAnnotation(annotation));
    return annotation;
  }

  remove(id: string): boolean {
    if (!/^[a-z0-9_-]+$/i.test(id)) return false;
    const file = join(this.dir, `${id}.md`);
    if (!existsSync(file)) return false;
    unlinkSync(file);
    return true;
  }

  contains(file: string): boolean {
    // The watcher reports a file under the real path of the folder (/private/var/... for /var/... on macOS), so both
    // sides are compared resolved, the folder possibly not existing yet.
    const dir = filePath(realPath(this.dir));
    // The file itself is not resolved: a link to a file elsewhere is still the folder's.
    const real = filePath(realPath(dirname(file)), basename(file));
    return real.startsWith(dir + "/") || real === dir;
  }
}
