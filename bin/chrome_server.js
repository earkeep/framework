#!/usr/bin/env node
// The machine's shared headless browser (src/server/chrome.ts starts it): a Playwright browser server on a fixed
// local port, behind a websocket path with a random token that only its info file tells. It exits after fifteen
// minutes in which no caller touched the heartbeat file, and as soon as the browser itself closes or crashes.
// Usage: chrome_server.js <port> <heartbeat file> <channel or ""> <info file>
import { randomBytes } from "node:crypto";
import { linkSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const [port, heartbeat, channel, infoFile] = process.argv.slice(2);
// EARKEEP_CHROME_IDLE_MS shortens the idle time for the tests.
const IDLE_MS = Number(process.env.EARKEEP_CHROME_IDLE_MS) || 15 * 60_000;
const { version } = createRequire(import.meta.url)("playwright-core/package.json");
// The token stays the same across restarts of the server (it is kept beside the info file), so a long-lived watch
// or IDE session that holds the endpoint can reconnect after the browser was restarted.
const tokenFile = join(dirname(infoFile), "token");
const kept = () => {
  try {
    const text = readFileSync(tokenFile, "utf8").trim();
    return /^[0-9a-f]{32}$/.test(text) ? text : undefined;
  } catch {
    return undefined;
  }
};
const token = (() => {
  const known = kept();
  if (known) return known;
  // Written aside and linked into place, so two servers starting together agree on one token and nobody reads it
  // half written; whoever loses the link takes the winner's.
  const made = randomBytes(16).toString("hex");
  const aside = `${tokenFile}.${process.pid}.new`;
  writeFileSync(aside, made, { mode: 0o600 });
  try {
    linkSync(aside, tokenFile);
    return made;
  } catch {
    const winner = kept();
    if (winner) return winner;
    // A file that is not a token (damaged): replaced, so the token is stable again from now on.
    rmSync(tokenFile, { force: true });
    try {
      linkSync(aside, tokenFile);
    } catch {
      // Another server replaced it first.
    }
    return kept() ?? made;
  } finally {
    rmSync(aside, { force: true });
  }
})();
const wsPath = `earkeep-chrome-${version}-${token}`;

const server = await chromium.launchServer({
  headless: true,
  ...(channel ? { channel } : {}),
  host: "127.0.0.1",
  port: Number(port),
  wsPath,
});
const browserPid = server.process().pid;
writeFileSync(infoFile, JSON.stringify({ pid: process.pid, version, channel, wsPath, browserPid }), { mode: 0o600 });
console.log(`Listening on port ${port} (playwright-core ${version}, ${channel || "chromium"}, browser pid ${browserPid}).`);

// Closed by us (idle, a signal) or by the browser going away: either way this process is done, or it would stay
// behind with a closed port until the next caller started a second one.
// Closing that hangs or fails must not leave the process behind either.
const stop = () => {
  setTimeout(() => process.exit(0), 10_000).unref();
  server.close().catch(() => process.exit(0));
};
server.on("close", () => {
  // Only our own record: a successor that already started has written its own.
  try {
    if (JSON.parse(readFileSync(infoFile, "utf8")).pid === process.pid) rmSync(infoFile, { force: true });
  } catch {
    // Gone already.
  }
  process.exit(0);
});
setInterval(
  () => {
    const last = statSync(heartbeat, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (Date.now() - last > IDLE_MS) stop();
  },
  Math.min(30_000, IDLE_MS / 2),
);
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
