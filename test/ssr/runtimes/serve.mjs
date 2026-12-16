// Run by Node: serve the built client and its pages, rendered, for a browser. Prints the URL.
// argv: <server module> <client folder>
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const [server, client] = process.argv.slice(2);
const { handler } = await import(pathToFileURL(server).href);
const types = { ".js": "text/javascript", ".css": "text/css" };
const browserHits = [];
const assets = async (request) => {
  const path = new URL(request.url).pathname;
  try {
    return new Response(await readFile(join(client, path)), {
      headers: { "content-type": types[extname(path)] ?? "application/octet-stream" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
};
const handle = handler(
  await readFile(join(client, "index.html"), "utf8"),
  assets,
  await readFile(join(client, "earkeep-resume.json"), "utf8"),
);
createServer(async (req, res) => {
  if (req.url === "/__hits") return res.end(JSON.stringify(browserHits));
  if (req.url === "/api/items") browserHits.push(req.url);
  const response = await handle(new Request(`http://${req.headers.host}${req.url}`, { headers: req.headers }));
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(0, "127.0.0.1", function () {
  process.stdout.write(`http://127.0.0.1:${this.address().port}\n`);
});
