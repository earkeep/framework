/**
 * The head bootstrap under a Content-Security-Policy (SSR-31): the inline script needs its hash (or a nonce) in `script-src`.
 * The host scripts need neither, being data blocks.
 */
import { bootstrap, type BuildTables } from "../server_protocol.ts";

/** The source expression for the bootstrap of a page whose runtime entry is `entry` and whose build is `tables` (`'sha256-...'`, base64 of the
 * script's text), for `script-src`. It is the same for every page of a build: the events the bootstrap listens for are the build's. */
export async function bootstrapHash(entry: string, tables: Pick<BuildTables, "events" | "blocking">): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bootstrap(entry, tables.events, tables.blocking))),
  );
  return `'sha256-${btoa(String.fromCharCode(...digest))}'`;
}
