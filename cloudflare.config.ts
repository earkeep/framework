// The docs site: docs/ served as static assets by an assets-only Worker
// (npm run docs:deploy, which runs `cf deploy docs`). The account comes from
// `cf` sign-in, and the custom domain is attached to the Worker once, in
// Cloudflare, not here. A plain object rather than `defineConfig` from
// cf/config, so the framework needs no `cf` dependency to deploy its docs.
export default {
  worker: {
    name: "earkeep-framework-docs",
    compatibilityDate: "2026-12-17",
    // Served only on its custom domain, not on a *.workers.dev address too.
    workersDev: false,
    previewUrls: false,
    assets: {
      htmlHandling: "auto-trailing-slash",
    },
  },
};
