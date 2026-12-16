declare module "virtual:earkeep/registry" {}
declare module "virtual:earkeep/stories" {}
declare module "virtual:earkeep/gallery" {}
declare module "virtual:earkeep/elements" {}
declare module "virtual:earkeep/manifest" {
  /** A parameter of a service: another service, deferred, made per call, or waited for. */
  type Dep = { kind: "token" | "lazy" | "factory" | "started"; token: string } | { kind: "props" } | { kind: "unresolved"; text: string };
  interface Manifest {
    /** Every service (a class or a constructing function) by key. */
    services: Record<string, { name: string; kind: "class" | "fn"; file: string; deps: Dep[]; provides: string[]; eager: boolean }>;
    /** Every element by tag: what its template holds, what it provides and the Needs it must declare. */
    views: Record<
      string,
      { name: string; token: string; vm: string | null; declared: boolean; children: string[]; provides: string[]; needs: string[] }
    >;
    /** The services each services file exports. */
    files: Record<string, string[]>;
  }
  const manifest: Manifest;
  export default manifest;
}
declare module "virtual:earkeep/resume-tables" {
  /** The server's half of the resume tables the plugin generates: `{ v, tags }`, the shape the renderer's `build.tables` takes. */
  export const tables: { v: number; tags: readonly string[] };
}
