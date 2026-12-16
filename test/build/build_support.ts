/** The projects and helpers the build tests share. */
import { afterAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import earkeep from "../../src/vite/index.ts";

export const framework = fileURLToPath(new URL("../../src/", import.meta.url));
export const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

export type Files = Record<string, string>;

/** A view element; `decorated` gives it its view model class (`<vm>.ts`) to provide: the root of an app. */
export const view = (name: string, vm: string, decorated = false) => `
import { ${decorated ? "container, " : ""}ViewElement, html } from "@earkeep/framework";
${decorated ? `import type { ${vm} as Impl } from "./${vm}";` : ""}
export interface ${vm} { readonly text: string }
${decorated ? "@container<[typeof Impl], []>()" : ""}
export class ${name} extends ViewElement<${vm}> {
  render(vm: ${vm}) { return html\`<p>\${vm.text}</p>\`; }
}`;

/** A minimal app: <x-hello-app> providing its ViewModel. Cases add or replace files. */
export const base: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel", true),
  "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "hello"; }`,
};

export async function buildProject(
  files: Files,
  options: { mode?: string; minify?: boolean; external?: string[]; serverRender?: boolean } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "earkeep-build-"));
  dirs.push(root);
  for (const [path, content] of Object.entries({ ...base, ...files })) {
    if (content === "") continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: options.mode ?? "production",
    resolve: {
      alias: [
        { find: /^@earkeep\/framework$/, replacement: `${framework}index.ts` },
        { find: /^@earkeep\/framework\/resume$/, replacement: `${framework}resume/runtime.ts` },
        { find: /^@earkeep\/framework\/(.*)$/, replacement: `${framework}$1.ts` },
      ],
    },
    plugins: [earkeep({ external: options.external, serverRender: options.serverRender })],
    build: { write: false, minify: options.minify ?? false },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
  const code = outputs.map((o) => ("code" in o ? o.code : String(o.source))).join("\n");
  const html = outputs
    .filter((o) => o.fileName.endsWith(".html"))
    .map((o) => ("source" in o ? String(o.source) : ""))
    .join("\n");
  return { code, html };
}
