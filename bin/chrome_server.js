#!/usr/bin/env node
// The machine's shared headless browser (src/server/chrome.ts starts it): a Playwright browser server on a fixed
// local port, which exits after fifteen minutes in which no caller touched the heartbeat file.
// Usage: chrome_server.js <port> <heartbeat file> [channel]
import { statSync } from "node:fs";
import { chromium } from "playwright-core";

const [port, heartbeat, channel] = process.argv.slice(2);
const IDLE_MS = 15 * 60_000;

const server = await chromium.launchServer({
  headless: true,
  ...(channel ? { channel } : {}),
  host: "127.0.0.1",
  port: Number(port),
  wsPath: "earkeep-chrome",
});

const stop = async () => {
  await server.close();
  process.exit(0);
};
setInterval(() => {
  const last = statSync(heartbeat, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (Date.now() - last > IDLE_MS) void stop();
}, 30_000);
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
