/** Which files the dev server scans as they come and change: the `include` glob and the `filter` option (docs/tooling.html#HMR-4). */
import { describe, it, expect, afterAll } from "vitest";
import { existsSync, realpathSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { cleanup, recordMessages, startDev, waitUntil, writeFile, writeProject, writeUntil, type Files } from "./helpers.ts";

afterAll(cleanup);

/** A view of `vm` that provides the view models `needs` names (each in its own file), or, with none, needs its own. */
const view = (name: string, vm: string, body = "", needs = [vm]) => `
import { ViewElement, container, html } from "@earkeep/framework";
${needs.map((n) => `import type { ${n} as ${n}Impl } from "./${n}.ts";`).join("\n")}
export interface ${vm} { readonly text: string }
@container<[${needs.map((n) => `typeof ${n}Impl`).join(", ")}], [${needs.length ? "" : vm}]>()
export class ${name} extends ViewElement<${vm}> {
  render(vm: ${vm}) { return html\`<p>\${vm.text}</p>${body}\`; }
}`;

const viewModel = (view: string, vm: string) => `
import type { ${vm} as ViewModel } from "./${view}.ts";
export class ${vm} implements ViewModel { text = "hello"; }`;

const files: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel"),
  "src/HelloAppViewModel.ts": viewModel("HelloApp", "HelloAppViewModel"),
  // A class the app's filter leaves out: no framework import, no ViewModel name.
  "src/engine.ts": `export class Engine { run() { return 1; } }`,
};

/** What the app scans: files that use the framework, and its view models by name. Every element in the registry, so it
 * names each one the analysis found. */
const options = {
  include: "src/**/*.ts",
  filter: (file: string, code: string) => /from "@earkeep\/framework"/.test(code) || /ViewModel\.ts$/.test(file),
  lazyElements: false,
};

const registryHas = async (url: string, name: string) => (await registry(url)).text.includes(name);

const registry = async (url: string) => {
  const res = await fetch(`${url}/@earkeep/registry`);
  return { status: res.status, text: await res.text() };
};

describe("sources the dev server scans (HMR-4)", () => {
  it("leaves out what the filter does not take", async () => {
    const root = realpathSync(writeProject(files));
    const dev = await startDev(root, options);
    try {
      expect((await registry(dev.url)).status).toBe(200);
      const engine = await dev.transformRequest("/src/engine.ts");
      expect(engine?.code).not.toContain("__ekModule");
      const app = await dev.transformRequest("/src/HelloApp.ts");
      expect(app?.code).toContain("__ekModule");
    } finally {
      await dev.close();
    }
  });

  it("takes a folder whose name matches include for no source", async () => {
    const root = realpathSync(writeProject({ ...files, "src/legacy.ts/notes.txt": "not code" }));
    const dev = await startDev(root, options);
    try {
      expect((await registry(dev.url)).status).toBe(200);
      writeFile(root, "src/other.ts/readme.txt", "also not code");
      // Later files are still scanned: the folders did not stop the scan, nor were they read as files.
      await writeUntil(
        root,
        "src/engine.ts",
        `import { UIElement, html } from "@earkeep/framework";
export class EngineBadge extends UIElement<{}> { render() { return html\`<b>engine</b>\`; } }`,
        () => registryHas(dev.url, "EngineBadge"),
        "the registry to list EngineBadge",
      );
      const after = await registry(dev.url);
      expect(after.status).toBe(200);
      expect(after.text).not.toContain("legacy.ts");
      expect(after.text).not.toContain("other.ts");
    } finally {
      await dev.close();
    }
  });

  it("scans a view added after it started, which an existing view now draws and needs", async () => {
    const root = realpathSync(writeProject(files));
    const dev = await startDev(root, options);
    try {
      expect((await registry(dev.url)).status).toBe(200);
      // As a commit lands: the new view and its view model, and the view that now draws it and lists its view model in its Needs.
      writeFile(root, "src/GreetingCardViewModel.ts", viewModel("GreetingCard", "GreetingCardViewModel"));
      writeFile(root, "src/GreetingCard.ts", view("GreetingCard", "GreetingCardViewModel", "", []));
      await writeUntil(
        root,
        "src/HelloApp.ts",
        `import "./GreetingCard.ts";\n${view("HelloApp", "HelloAppViewModel", "<x-greeting-card></x-greeting-card>", ["HelloAppViewModel", "GreetingCardViewModel"])}`,
        async () => (await dev.transformRequest("/src/HelloApp.ts"))?.code.includes("GreetingCardViewModel") ?? false,
        "the registry to list GreetingCard",
      );
      const after = await registry(dev.url);
      expect(after.text).not.toContain("Needs does not match");
      expect(after.status).toBe(200);
    } finally {
      await dev.close();
    }
  });

  it("scans a file once an edit makes the filter take it, and drops it once an edit makes the filter leave it", async () => {
    const root = realpathSync(writeProject(files));
    const dev = await startDev(root, options);
    try {
      expect((await registry(dev.url)).text).not.toContain("EngineBadge");
      const messages = recordMessages(dev);
      const badge = `import { UIElement, html } from "@earkeep/framework";
export class EngineBadge extends UIElement<{}> { render() { return html\`<b>engine</b>\`; } }`;
      // The registry changes when the plugin learns of the edit; the reload follows from the hot update, so wait for both.
      await writeUntil(
        root,
        "src/engine.ts",
        badge,
        async () => (await registryHas(dev.url, "EngineBadge")) && messages.count("full-reload") > 0,
        "the registry to list EngineBadge and the page to be told to reload",
      );
      expect((await dev.transformRequest("/src/engine.ts"))?.code).toContain("__ekModule");
      const reloads = messages.count("full-reload");
      await writeUntil(
        root,
        "src/engine.ts",
        `export class Engine { run() { return 2; } }`,
        async () => !(await registryHas(dev.url, "EngineBadge")) && messages.count("full-reload") > reloads,
        "the registry to drop EngineBadge and the page to be told to reload",
      );
      expect((await dev.transformRequest("/src/engine.ts"))?.code).not.toContain("__ekModule");
    } finally {
      await dev.close();
    }
  });

  it("drops a source file that is deleted, and reloads the page", async () => {
    const badge = `import { UIElement, html } from "@earkeep/framework";
export class ExtraBadge extends UIElement<{}> { render() { return html\`<b>extra</b>\`; } }`;
    const root = realpathSync(writeProject({ ...files, "src/ExtraBadge.ts": badge }));
    const dev = await startDev(root, options);
    try {
      expect((await registry(dev.url)).text).toContain("ExtraBadge");
      const messages = recordMessages(dev);
      // The watcher may still be scanning the folder when the file goes (chokidar reports nothing for what it has not
      // finished reading), so the deletion is repeated, with the file put back in between, until the unlink is seen:
      // the registry drops the class and the page is told to reload after that deletion.
      let last = 0;
      let reloadsBeforeUnlink = Infinity;
      let reloadsAtReadd = -1;
      let readdAt = 0;
      await waitUntil(async () => {
        const has = await registryHas(dev.url, "ExtraBadge");
        if (!has) return messages.count("full-reload") > reloadsBeforeUnlink;
        if (Date.now() - last >= 500) {
          last = Date.now();
          if (existsSync(join(root, "src/ExtraBadge.ts"))) {
            // A file put back has its own reload coming; delete again once it has arrived (or, if the watcher missed the add too, after a while).
            if (messages.count("full-reload") <= reloadsAtReadd && Date.now() - readdAt < 5000) return false;
            reloadsBeforeUnlink = messages.count("full-reload");
            unlinkSync(join(root, "src/ExtraBadge.ts"));
          } else {
            reloadsAtReadd = messages.count("full-reload");
            readdAt = Date.now();
            writeFile(root, "src/ExtraBadge.ts", badge);
          }
        }
        return false;
      }, "the registry to drop ExtraBadge and the page to be told to reload");
    } finally {
      await dev.close();
    }
  });
});
