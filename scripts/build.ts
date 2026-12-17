// Builds what npm ships: `dist/` (src/ compiled to JavaScript with declarations, `.ts` import specifiers rewritten
// to `.js`) and its two command wrappers. In the repository the package is used from src/ (Node refuses to strip types
// under node_modules, so an installed copy cannot be); `prepack` points the manifest's `exports` and `bin` at dist/
// for the tarball and `postpack` puts the repository's manifest back.
//
//   node scripts/build.ts             build dist/
//   node scripts/build.ts prepack     build dist/ and point package.json at it
//   node scripts/build.ts postpack    restore package.json
//   node scripts/build.ts release [npm publish arguments]
//                                     publish: npm sends the registry the manifest it reads after packing, which postpack has
//                                     already restored, so this publishes with the manifest pointed at dist/ throughout
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const manifestPath = join(root, "package.json");
const keptPath = join(root, "package.json.source");

type Exports = Record<string, string>;

/** `./src/a/b.ts` is `./dist/a/b.js` with `./dist/a/b.d.ts` for types. */
export function publishedExports(source: Exports): Record<string, { types: string; default: string }> {
  const out: Record<string, { types: string; default: string }> = {};
  for (const [key, file] of Object.entries(source)) {
    const base = file.replace(/^\.\/src\//, "./dist/").replace(/\.ts$/, "");
    out[key] = { types: `${base}.d.ts`, default: `${base}.js` };
  }
  return out;
}

function build(): void {
  const dist = join(root, "dist");
  rmSync(dist, { recursive: true, force: true });
  const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  execFileSync(process.execPath, [tsc, "-p", join(root, "tsconfig.build.json")], { cwd: root, stdio: "inherit" });
  // Ambient declarations of the virtual modules are not emitted by tsc.
  copyFileSync(join(root, "src/virtual.d.ts"), join(dist, "virtual.d.ts"));
  // tsc keeps a `/// <reference path>` to it as a path into src/, which is not shipped: point it at the copy.
  for (const entry of readdirSync(dist, { recursive: true, encoding: "utf8" })) {
    if (!entry.endsWith(".d.ts")) continue;
    const file = join(dist, entry);
    const text = readFileSync(file, "utf8");
    const fixed = text.replace(
      /(<reference path=")[^"]*src\/virtual\.d\.ts"/g,
      `$1${relative(dirname(file), join(dist, "virtual.d.ts")).replace(/^(?!\.)/, "./")}"`,
    );
    if (fixed !== text) writeFileSync(file, fixed);
  }
  // The commands: the repository's wrappers import src/*.ts, the installed ones the compiled files.
  mkdirSync(join(dist, "bin"), { recursive: true });
  for (const name of ["earkeep.js", "earkeep_ssr.js"]) {
    const text = readFileSync(join(root, "bin", name), "utf8").replace(/"\.\.\/src\/(.+)\.ts"/g, '"../$1.js"');
    if (text.includes("/src/")) throw new Error(`bin/${name} imports something build.ts does not rewrite.`);
    const target = join(dist, "bin", name);
    writeFileSync(target, text);
    chmodSync(target, 0o755);
  }
}

function prepack(): void {
  // A manifest already pointed at dist/ (a pack that did not finish) is not the source: say so instead of guessing which
  // edits since then to keep.
  if (existsSync(keptPath))
    throw new Error("package.json.source is left from a pack that did not finish: run `node scripts/build.ts postpack`.");
  build();
  const text = readFileSync(manifestPath, "utf8");
  writeFileSync(keptPath, text);
  const manifest = JSON.parse(text);
  manifest.exports = {
    ...publishedExports(manifest.exports),
    "./virtual": { types: "./dist/virtual.d.ts" },
    "./package.json": "./package.json",
  };
  // Without a leading "./": npm drops (with a warning) a bin path that has one.
  manifest.bin = { earkeep: "dist/bin/earkeep.js", "earkeep-ssr": "dist/bin/earkeep_ssr.js" };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
}

function postpack(): void {
  if (existsSync(keptPath)) renameSync(keptPath, manifestPath);
}

function release(args: string[]): void {
  prepack();
  try {
    // The scripts are off: prepack has run, and postpack must wait until npm has sent the manifest.
    execFileSync("npm", ["publish", "--ignore-scripts", ...args], { cwd: root, stdio: "inherit" });
  } finally {
    postpack();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const step = process.argv[2];
  if (step === "prepack") prepack();
  else if (step === "postpack") postpack();
  else if (step === "release") release(process.argv.slice(3));
  else if (step === undefined) build();
  else throw new Error(`Unknown step ${step}.`);
}
