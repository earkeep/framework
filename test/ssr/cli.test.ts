/** The earkeep-ssr command. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main, parseArgs } from "../../src/ssr/cli.ts";

/** A client build's folder: what `vite build` leaves of the resume build, with no tag of the app in it. */
function client(): string {
  const dir = mkdtempSync(join(tmpdir(), "earkeep-ssr-client-"));
  writeFileSync(join(dir, "earkeep-resume.json"), JSON.stringify({ entry: "/assets/resume-x.js", tables: { v: 1, tags: [] } }));
  return dir;
}

const entry = join(import.meta.dirname, "fixtures/entry.ts");
const bare = join(import.meta.dirname, "fixtures/bare.ts");
const bin = join(import.meta.dirname, "../../bin/earkeep_ssr.js");

afterEach(() => {
  vi.restoreAllMocks();
  process.removeAllListeners("SIGINT");
  process.removeAllListeners("SIGTERM");
});

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  return port;
}

async function app(): Promise<{ server: Server; url: string }> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<x-cli-page></x-cli-page>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe("arguments", () => {
  it("reads positionals, --flag value, --flag=value, repeated and bare flags", () => {
    const args = parseArgs(["a", "--out", "x", "--allow-host=one", "--allow-host", "two", "b", "--verbose"]);
    expect(args.positional).toEqual(["a", "b"]);
    expect(Object.fromEntries(args.flags)).toEqual({ out: ["x"], "allow-host": ["one", "two"], verbose: ["true"] });
  });
});

describe("earkeep-ssr", () => {
  it("prints usage, and rejects what it does not know or lacks", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    for (const command of [[], ["help"], ["--help"]]) expect(await main(command)).toBe(0);
    expect(log.mock.calls[0][0]).toContain("earkeep-ssr render --entry");
    await expect(main(["nope"])).rejects.toThrow(/Unknown command nope/);
    await expect(main(["render"])).rejects.toThrow(/needs --upstream/);
    await expect(main(["render", "--upstream", "http://x.test"])).rejects.toThrow(/needs --entry/);
    await expect(main(["render", "--upstream", "http://x.test", "--entry", bare])).rejects.toThrow(/needs --client/);
    const empty = mkdtempSync(join(tmpdir(), "earkeep-ssr-empty-"));
    await expect(main(["render", "--upstream", "http://x.test", "--entry", bare, "--client", empty])).rejects.toThrow(
      /earkeep-resume\.json does not exist/,
    );
    rmSync(empty, { recursive: true, force: true });
    await expect(main(["prerender"])).rejects.toThrow(/at least one route/);
  });

  it("prerenders routes with the app's server module and its setup, exiting 1 when one failed", async () => {
    const { server, url } = await app();
    const out = client();
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((m: string) => void errors.push(m));
    try {
      expect(await main(["prerender", "/", "--entry", entry, "--upstream", url, "--out", out, "--timeout", "5000"])).toBe(0);
      expect(readFileSync(join(out, "index.html"), "utf8")).toContain("rendered for en-US");
      writeFileSync(join(out, "index.html"), "<x-cli-page></x-cli-page>");
      // Served from the built site; a timeout too short to finish fails the route.
      expect(await main(["prerender", "/", "--entry", bare, "--out", out, "--timeout", "0"])).toBe(1);
      expect(errors.join("\n")).toMatch(/did not finish rendering/);
    } finally {
      server.close();
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("serves rendered pages until a signal", async () => {
    const { server, url } = await app();
    const handlers = new Map<string, () => void>();
    vi.spyOn(process, "once").mockImplementation(
      ((event: string, handler: () => void) => (handlers.set(event, handler), process)) as never,
    );
    const exited = new Promise<number>((resolve) =>
      vi.spyOn(process, "exit").mockImplementation(((code: number) => resolve(code)) as never),
    );
    const errors: string[] = [];
    const dir = client();
    vi.spyOn(console, "error").mockImplementation((m: string) => void errors.push(m));
    try {
      const port = await freePort();
      void main([
        "render",
        "--entry",
        entry,
        "--client",
        dir,
        "--upstream",
        url,
        "--listen",
        `127.0.0.1:${port}`,
        "--allow-host",
        "api.test",
      ]);
      await vi.waitFor(() => expect(handlers.has("SIGTERM")).toBe(true));
      const html = await (await fetch(`http://127.0.0.1:${port}/`, { headers: { "accept-language": "cs" } })).text();
      expect(html).toContain("rendered for cs");
      // A handler that fails is logged.
      handlers.get("SIGINT")!();
      expect(await exited).toBe(0);
      expect(errors[0]).toBe(`earkeep-ssr: listening on 127.0.0.1:${port}, rendering pages from ${url}`);
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("listens on every address, at a bare port or :8080, prerenders into dist, and logs what fails", async () => {
    const listen = vi.fn((_port: number, _host: string, done: () => void) => done());
    let onError!: (e: unknown) => void;
    const prerendered: { out: string }[] = [];
    vi.doMock("../../src/ssr/node.ts", async (original) => ({
      ...(await original<typeof import("../../src/ssr/node.ts")>()),
      serve: (_handler: unknown, report: (e: unknown) => void) => ((onError = report), { listen, close: () => {} }),
      readResumeBuild: () => ({ tables: { v: 1, tags: [] } }),
      prerender: async (options: { out: string }) => (prerendered.push(options), { written: [], failed: [] }),
    }));
    vi.resetModules();
    const { main: mocked } = await import("../../src/ssr/cli.ts");
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((m: string) => void errors.push(m));
    void mocked(["render", "--entry", bare, "--client", "c", "--upstream", "http://x.test"]);
    await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(1));
    void mocked(["render", "--entry", bare, "--client", "c", "--upstream", "http://x.test", "--listen", "9000"]);
    await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(2));
    void mocked(["render", "--entry", bare, "--client", "c", "--upstream", "http://x.test", "--listen", ":9001"]);
    await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(3));
    expect(listen.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      [8080, "0.0.0.0"],
      [9000, "0.0.0.0"],
      [9001, "0.0.0.0"],
    ]);
    expect(await mocked(["prerender", "/", "--entry", bare])).toBe(0);
    expect(prerendered[0].out).toBe("dist");
    onError(new Error("a reply failed"));
    expect(errors).toContain("earkeep-ssr: a reply failed");
    vi.doUnmock("../../src/ssr/node.ts");
  });

  it("runs from bin, exiting 1 with the message on failure", async () => {
    const run = (...args: string[]) =>
      new Promise<{ code: number; stdout: string; stderr: string }>((resolve) =>
        execFile(process.execPath, [bin, ...args], (error, stdout, stderr) =>
          resolve({ code: error ? (error.code as number) : 0, stdout, stderr }),
        ),
      );
    const help = await run("help");
    expect([help.code, help.stdout]).toEqual([0, expect.stringContaining("earkeep-ssr prerender")]);
    const failed = await run("nope");
    expect([failed.code, failed.stderr]).toEqual([1, expect.stringContaining("Unknown command nope")]);
  });
});
