/** The test app (test/app), built by the framework's plugin, rendered in this process. */
import { describe, it, expect, vi } from "vitest";
import { createRenderer, linkHeader, upstreamFetcher } from "../../../src/ssr/render.ts";
import { runtime } from "../../../src/ssr/install.ts";
import { build, api, page, stateOf, strip } from "./helpers.ts";
import { observed, stopped } from "../app/src/items_model.ts";
import "../app/src/items_app.ts";

const renderer = createRenderer({ build });
const render = (user = "ada", path = "/", fetch = api()) =>
  renderer.render({ url: `https://app.test${path}`, html: page, headers: { cookie: `session=${user}` }, fetch });

describe("a render", () => {
  it("returns the page as the app drew it, once its starts and its late elements are done (SSR-4, SSR-20)", async () => {
    const result = await render();
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    const html = strip(result.html);
    expect(result.html).toMatch(/^<!DOCTYPE html><html lang="en">/);
    expect(html).toContain("<h1>Items of ada</h1>");
    expect(html).toContain('<li class="done"><button>Second</button></li>');
    expect(html).toContain("<x-late-badge><b>late</b></x-late-badge>");
    expect(html).not.toContain("Loading…");
  });

  it("does not mark the result as a server render", async () => {
    expect((await render()).html).not.toContain("data-earkeep-render");
  });

  it("writes shadow roots as declarative shadow DOM, with their styles (SSR-9)", async () => {
    const result = await render();
    expect(result.html).toMatch(
      /<x-pill data-kind="note" label="rendered on the server"[^>]*><template shadowrootmode="open"><style data-earkeep-style>\s*span \{\s*color: rgb\(0, 128, 0\);\s*\}\s*<\/style><span data-kind="note">rendered on the server<\/span><\/template>/,
    );
  });

  it("writes the state of Snapshot models into the page (SSR-5)", async () => {
    expect(stateOf((await render()).html)).toEqual({
      "@earkeep/framework/test/ssr/app/src/items_model#ItemsModel": {
        items: expect.arrayContaining([expect.objectContaining({ title: "Hello ada" })]),
        note: "rendered on the server",
        user: "ada",
      },
    });
  });

  it("sends the visitor's cookies with the page's own requests, marked as the render's (SSR-2)", async () => {
    const hits: Request[] = [];
    await render("grace", "/", api({ hits }));
    expect(hits.map((h) => [new URL(h.url).href, h.headers.get("cookie"), h.headers.get("x-earkeep-render")])).toEqual([
      ["https://app.test/api/items", "session=grace", "subrequest"],
    ]);
  });

  it("lists the page's scripts and styles for preloading", async () => {
    const { preload } = await render();
    expect(linkHeader(preload)).toBe("</src/main.ts>; rel=modulepreload, </app.css>; rel=preload; as=style");
  });

  it("stops the page's models and clears its timers once rendered (SSR-11)", async () => {
    const intervals: unknown[] = [];
    const setInterval = vi.spyOn(runtime, "setInterval").mockImplementation(((...args: Parameters<typeof runtime.setInterval>) => {
      const handle = globalThis.setTimeout(() => {}, 60_000);
      intervals.push(handle);
      void args;
      return handle;
    }) as typeof runtime.setInterval);
    const clear = vi.spyOn(runtime, "clearTimeout");
    try {
      await render("linus");
    } finally {
      setInterval.mockRestore();
    }
    expect(intervals).toHaveLength(1);
    expect(clear).toHaveBeenCalledWith(intervals[0]);
    await vi.waitFor(() => expect(stopped).toContain("linus"));
  });
});

describe("a render that fails", () => {
  it("returns the page as it was sent, with the error and the element it came from (SSR-3, SSR-20)", async () => {
    const result = await render("ada", "/broken");
    expect(result.ok).toBe(false);
    expect(result.html).toBe(page);
    expect(result.preload).toEqual([]);
    expect(result.errors.join("\n")).toMatch(/The items service is down in html > body > x-items-app/);
  });

  it("gives up after its timeout (SSR-3)", async () => {
    const slow = createRenderer({ build, timeout: 50 });
    const result = await slow.render({
      url: "https://app.test/",
      html: page,
      fetch: () => new Promise<Response>(() => {}),
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([expect.stringMatching(/did not finish rendering within 50 ms \(\d+ pending tasks\)/)]);
  });
});

describe("several renders at once", () => {
  it("keep each page, its cookies, its state and its elements to itself (SSR-10)", async () => {
    const users = Array.from({ length: 12 }, (_, i) => `user${i}`);
    // Answered all at once, so the pages change in one turn: each draws in its own, reading its own location.
    const fetch = api({ together: users.length });
    const results = await Promise.all(users.map((user) => render(user, `/u/${user}`, fetch)));
    results.forEach((result, i) => {
      const user = users[i];
      expect(result.errors).toEqual([]);
      const html = strip(result.html);
      expect(html).toContain(`<h1>Items of ${user}</h1>`);
      expect(html).toContain(`<p class="path" style="font-size:12px" data-user="${user}">/u/${user}</p>`);
      expect(html).toContain(`Hello ${user}<`);
      for (const other of users) if (other !== user) expect(html).not.toContain(`Hello ${other}<`);
      expect(stateOf(result.html)).toEqual({
        "@earkeep/framework/test/ssr/app/src/items_model#ItemsModel": expect.objectContaining({
          user,
          items: expect.arrayContaining([expect.objectContaining({ title: `Hello ${user}` })]),
        }),
      });
    });
  });

  it("keep each page apart when answers come back in another order than the requests went out", async () => {
    const users = ["a", "b", "c", "d"];
    const fetch = api({ delay: (user) => (users.length - users.indexOf(user)) * 5 });
    const results = await Promise.all(users.map((user) => render(user, `/u/${user}`, fetch)));
    results.forEach((result, i) =>
      expect(strip(result.html)).toContain(`<p class="path" style="font-size:12px" data-user="${users[i]}">/u/${users[i]}</p>`),
    );
  });

  it("draw each page in its own render when shared state changes every page at once (SSR-10)", async () => {
    const { clock } = await import("../app/src/ui/clock_face.ts");
    const users = ["a", "b", "c"];
    // The pages wait for their items until the clock has ticked.
    let release!: () => void;
    const ticked = new Promise<void>((r) => (release = r));
    const answer = api();
    const fetch = async (request: Request) => (await ticked, answer(request));
    const results = Promise.all(users.map((user) => render(user, `/u/${user}`, fetch)));
    await new Promise((r) => setTimeout(r, 20));
    clock.now = 42;
    await new Promise((r) => setTimeout(r, 20));
    release();
    for (const [i, result] of (await results).entries()) expect(strip(result.html)).toContain(`<i>42 at /u/${users[i]}</i>`);
  });

  it("run an effect in the page it was made in when shared state changes every page at once (SSR-2, SSR-10)", async () => {
    const { clock } = await import("../app/src/ui/clock_face.ts");
    observed.length = 0;
    const users = ["a", "b", "c"];
    let release!: () => void;
    const ticked = new Promise<void>((r) => (release = r));
    const hits: Request[] = [];
    const answer = api({ hits });
    const fetch = async (request: Request) => (await ticked, answer(request));
    const results = Promise.all(users.map((user) => render(user, `/u/${user}`, fetch)));
    await new Promise((r) => setTimeout(r, 20));
    clock.now = 43;
    await new Promise((r) => setTimeout(r, 20));
    release();
    await results;
    expect(observed.map((o) => o.path).sort()).toEqual(users.map((u) => `/u/${u}`));
    const sent = hits.filter((h) => new URL(h.url).pathname === "/effect");
    expect(sent.map((h) => [new URL(h.url).origin, h.headers.get("cookie")]).sort()).toEqual(
      users.map((u) => ["https://app.test", `session=${u}`]),
    );
  });

  it("run an effect made outside every page outside every page, even when a page's own run drains it", async () => {
    const { clock } = await import("../app/src/ui/clock_face.ts");
    const { watch } = await import("@earkeep/framework");
    const seen: string[] = [];
    // Made at module level, as a server's start would: no page, so the idle window's.
    const stop = watch(
      () => clock.now,
      () => void seen.push(location.pathname),
    );
    try {
      let wrote = false;
      const answer = api();
      // Written from inside a page, whose own run then drains the queue.
      const fetch = async (request: Request) => {
        if (!wrote) {
          wrote = true;
          clock.now += 1;
        }
        return answer(request);
      };
      await Promise.all(["a", "b"].map((user) => render(user, `/u/${user}`, fetch)));
      expect(seen).toEqual(["/"]);
      // After the pages are gone it runs against the idle window, without throwing.
      clock.now += 1;
      await new Promise((r) => setTimeout(r, 0));
      expect(seen).toEqual(["/", "/"]);
    } finally {
      stop();
    }
  });

  it("run an effect made in a page after the page is over against the idle window", async () => {
    const { watch } = await import("@earkeep/framework");
    const { clock: shared } = await import("../app/src/ui/clock_face.ts");
    const seen: string[] = [];
    const answer = api();
    // Made while the page renders, then written once it has ended: its way in must not hold the page.
    const fetch = async (request: Request) => {
      // After an await, as in a model's start(): no scope disposes it with the page.
      await null;
      watch(
        () => shared.now,
        () => void seen.push(location.pathname),
      );
      return answer(request);
    };
    await render("ada", "/u/ada", fetch);
    // The handle is emptied a tick after the render ends.
    await new Promise((r) => setTimeout(r, 10));
    shared.now += 1;
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual(["/"]);
  });

  it("keep one page's failure from another", async () => {
    const [broken, fine] = await Promise.all([render("ada", "/broken"), render("grace")]);
    expect(broken.ok).toBe(false);
    expect(fine.ok).toBe(true);
    expect(fine.errors).toEqual([]);
  });
});

describe("the page's requests", () => {
  it("go to an upstream origin, keeping the path and query (SSR-2)", async () => {
    const seen: string[] = [];
    const { createServer } = await import("node:http");
    const server = createServer((req, res) => {
      seen.push(req.url!);
      res.setHeader("content-type", "application/json");
      res.end("[]");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address() as { port: number };
      const result = await render("ada", "/", upstreamFetcher(`http://127.0.0.1:${port}`));
      expect(result.ok).toBe(true);
      expect(seen).toEqual(["/api/items"]);
    } finally {
      server.close();
    }
  });
});
