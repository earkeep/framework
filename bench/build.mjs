// Builds every app into dist/<name> with production settings.
process.env.NODE_ENV = "production";
import { build, runnerImport } from "vite";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import solid from "vite-plugin-solid";
import { svelte } from "@sveltejs/vite-plugin-svelte";

const here = fileURLToPath(new URL(".", import.meta.url));
// The plugin is TypeScript with syntax Node cannot strip: load it through Vite.
const {
  module: { default: earkeep },
} = await runnerImport(fileURLToPath(new URL("../src/vite/index.ts", import.meta.url)));
const framework = fileURLToPath(new URL("../src/", import.meta.url));
const apps = {
  vanilla: [],
  react: [],
  vue: [vue()],
  solid: [solid()],
  lit: [],
  svelte: [svelte()],
  // Client-only, like every other app here.
  earkeep: [earkeep({ serverRender: false })],
};
const only = process.argv.slice(2);
for (const [name, plugins] of Object.entries(apps)) {
  if (only.length && !only.includes(name)) continue;
  await build({
    root: `${here}apps/${name}`,
    base: "./",
    configFile: false,
    logLevel: "warn",
    mode: "production",
    plugins,
    resolve: {
      alias: [
        { find: /^@earkeep\/framework$/, replacement: `${framework}index.ts` },
        { find: /^@earkeep\/framework\/(.*)$/, replacement: `${framework}$1.ts` },
      ],
    },
    build: { outDir: `${here}dist/${name}`, emptyOutDir: true, reportCompressedSize: false, minify: process.env.MINIFY !== "0" },
  });
  console.log(`built ${name}`);
}
