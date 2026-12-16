import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import earkeep from "../../src/vite/index.ts";

const framework = fileURLToPath(new URL("../../src/", import.meta.url));

/** In-memory todos for the dev server, so the app runs in a browser against a real HTTP API. */
function todoApi() {
  let todos = [
    { id: "1", title: "Read the docs", done: true, tags: ["docs"] },
    { id: "2", title: "Write a view element", done: false, tags: [] },
  ];
  type Server = { middlewares: import("vite").Connect.Server };
  const serve = (server: Server) => {
    server.middlewares.use("/api/todos", (req, res) => {
      if (req.method === "PUT") {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          todos = JSON.parse(body);
          res.statusCode = 204;
          res.end();
        });
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(todos));
    });
  };
  return { name: "todo-api", configureServer: serve, configurePreviewServer: serve };
}

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  resolve: {
    alias: [
      { find: /^@earkeep\/framework$/, replacement: `${framework}index.ts` },
      { find: /^@earkeep\/framework\/resume$/, replacement: `${framework}resume/runtime.ts` },
      { find: /^@earkeep\/framework\/(.*)$/, replacement: `${framework}$1.ts` },
    ],
  },
  plugins: [
    earkeep({
      // `reactivity/private_state.ts` shows what a getter over `#` fields does (RX-19), which the check would refuse.
      checks: { privateGetters: "off" },
      // The views these tests mount over a view model of their own (`provide`), without services behind them.
      external: [
        "@earkeep/framework/test/app/src/asyncinject/*",
        "@earkeep/framework/test/app/src/templates/*",
        "@earkeep/framework/test/app/src/jsx/*",
        "@earkeep/framework/test/app/src/lifetimes/*",
      ],
    }),
    todoApi(),
  ],
  test: {
    name: "app",
    environment: "happy-dom",
    include: ["tests/**/*.test.{ts,tsx}"],
    // happy-dom's MutationObserver is collected by the garbage collector: see the file.
    setupFiles: ["./happy_dom_observers.ts"],
  },
});
