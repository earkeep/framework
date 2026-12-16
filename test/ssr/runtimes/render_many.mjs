// Run by Node and Bun: render a page for each user at once with the built server module, and print the pages.
// argv: <server module> <client index.html> <user>...
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const [server, index, ...users] = process.argv.slice(2);
const { handler } = await import(pathToFileURL(server).href);
const handle = handler(readFileSync(index, "utf8"), undefined, readFileSync(join(dirname(index), "earkeep-resume.json"), "utf8"));
const pages = await Promise.all(
  users.map((user) => handle(new Request(`https://app.test/u/${user}`, { headers: { cookie: `session=${user}` } })).then((r) => r.text())),
);
process.stdout.write(JSON.stringify(pages));
