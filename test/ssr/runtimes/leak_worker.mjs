// The leak check (leak_core.mjs) as a Worker, for workerd started with --expose-gc. Each step is a request of its
// own, as a server's traffic is: GET /warm?perRound=, /round?perRound= (as many times as wanted), /report.
// workerd also scans its native stack conservatively: one long request would leave words on it that look like
// pointers to some page, and keep it.
import * as server from "./server.js";
import { leakCheck } from "./leak_core.mjs";

let check = null;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const perRound = Number(url.searchParams.get("perRound"));
    check ??= leakCheck(server, env.PAGE, () => globalThis.gc(), env.RESUME);
    if (url.pathname === "/warm") await check.warm(perRound);
    else if (url.pathname === "/round") await check.round(perRound);
    else return Response.json(await check.report());
    return new Response(null, { status: 204 });
  },
};
