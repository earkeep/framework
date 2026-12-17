// Assembles the site served at the package's homepage: the landing page in site/ at the root and the docs' pages
// under /docs/, leaving out the checks and indexes that live beside the pages for the test suite. `npm run
// site:deploy` builds into dist-site/ and deploys that folder (cloudflare.config.ts).
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist-site");
const served = /\.(html|css|js|svg|png|ico|txt)$/;

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "docs"), { recursive: true });
for (const [from, to] of [
  ["site", out],
  ["docs", join(out, "docs")],
]) {
  for (const name of readdirSync(join(root, from))) {
    if (served.test(name) && name !== "build.js") cpSync(join(root, from, name), join(to, name));
  }
}
console.log(`site: built ${out}`);
