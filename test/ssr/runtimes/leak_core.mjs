// Renders many pages at once, some failing, holding each page's document and window only weakly, to see whether
// any outlives its request. Shared by leak.mjs (Node, Bun) and leak_worker.mjs (workerd).

/** `server`: the built server module; `page`: the client's index.html; `gc`: the runtime's forced collection; `resume`: its earkeep-resume.json. */
export function leakCheck(server, page, gc, resume) {
  let watching = false;
  let rendered = 0;
  const refs = [];
  server.watchPages((p) => {
    if (watching) refs.push(new WeakRef(p.document), new WeakRef(p.window));
  });
  const handle = server.handler(page, undefined, resume);
  const round = (n) =>
    Promise.all(
      Array.from({ length: n }, (_, i) => {
        // Every tenth page fails, as when a service it needs is down.
        const path = i % 10 === 9 ? "/broken" : `/u/user${i}`;
        return handle(new Request(`https://app.test${path}`, { headers: { cookie: `session=user${i}` } })).then((r) => r.text());
      }),
    );
  /** A WeakRef keeps its target until the job that read it ends: collect between turns, a few times. */
  const collect = async () => {
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 20));
      gc();
    }
  };
  return {
    /** Modules, compiled templates and caches, loaded before anything is measured. */
    async warm(perRound) {
      for (let i = 0; i < 20; i++) await round(perRound);
      await collect();
    },
    /** One round of pages, watched. */
    async round(perRound) {
      watching = true;
      rendered += (await round(perRound)).length;
      watching = false;
    },
    async report() {
      // The runtime may hold on to the last render's page until the next one: render one more.
      await round(1);
      await collect();
      const alive = refs.flatMap((r, i) => (r.deref() ? [i >> 1] : []));
      // Which pages, in the order their renders began, for when some stay.
      return { rendered, watched: refs.length, alive: alive.length, pages: [...new Set(alive)] };
    },
  };
}
