import { describe, it, expect } from "vitest";

// A garbage collection, wherever the test runs: the flag is read when the context is made. (Imported here, not at the
// top, because the browser project, which skips this test, cannot load node's modules.)
async function collect() {
  // Named by variable: this project's types are the browser's, and Vite must leave the import to node.
  const [vm, v8] = ["node:vm", "node:v8"];
  const [{ runInNewContext }, { setFlagsFromString }] = await Promise.all([import(/* @vite-ignore */ vm), import(/* @vite-ignore */ v8)]);
  setFlagsFromString("--expose-gc");
  (runInNewContext("gc") as () => void)();
}

// Only where the bug is: happy-dom before 21.
describe.skipIf(!("happyDOM" in window) || Number(/HappyDOM\/(\d+)/.exec(navigator.userAgent)?.[1]) >= 21)(
  "a MutationObserver in happy-dom",
  () => {
    it("goes on delivering after a garbage collection (test/app/happy_dom_observers.ts)", async () => {
      const host = document.createElement("div");
      document.body.append(host);
      let delivered = 0;
      const observer = new MutationObserver((records) => (delivered += records.length));
      observer.observe(host, { childList: true });
      // A WeakRef's target lives until the job that made it ends: collect in a later one.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await collect();
      host.append(document.createElement("p"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(delivered).toBe(1);
      observer.disconnect();
      host.remove();
    });
  },
);
