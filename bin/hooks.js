#!/usr/bin/env node
// Points git at this package's hooks (.githooks) only when the package is the
// root of its own repository, as when it is developed on its own. Inside
// another repository (a monorepo that holds it as packages/framework, split
// out with `git subtree split`), that repository's hooks are its own business,
// and setting core.hooksPath there would replace them.
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(dirname(fileURLToPath(import.meta.url)));
try {
  const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: here, encoding: "utf8" }).trim();
  if (realpathSync(top) === realpathSync(here) && existsSync(join(here, ".githooks"))) {
    execFileSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: here });
  }
} catch {
  // Not a git checkout (an installed copy): nothing to point.
}
