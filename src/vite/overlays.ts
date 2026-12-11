/** What the plugin writes for the overlay design: the registration after a view, the erased decorator and import,
 * the manifest of services and views, the generated declarations and the report of derived Needs. */
import ts from "typescript";
import { dirname, relative } from "node:path";
import type { Project } from "./analyze.ts";
import type { Analysis, ClassInfo, ComponentInfo, Ref } from "./types.ts";
import { decoratorOf, deriveNeeds } from "./services.ts";
import { filePath } from "./paths.ts";

const display = (token: string) => token.split("#").pop()!.split("/").pop()!;

export interface Edit {
  pos: number;
  end?: number;
  text: string;
}

/** The `registerOverlay(View, …)` statements for a view with a declaration that provides something. */
export function registration(name: string, c: ComponentInfo, relative: (file: string) => string): { before: string; after: string } | null {
  const d = c.declared;
  if (!d?.members.length) return null;
  const seen = new Set<string>();
  const members = d.members.filter((m) => !seen.has(m.service.key) && !!seen.add(m.service.key));
  const modules = [...new Set(members.map((m) => m.module))];
  const list = members.map((m) => ({
    token: m.service.key,
    label: m.service.name,
    kind: m.service.kind,
    provides: m.service.provides,
    module: modules.indexOf(m.module),
    name: m.exportName,
    deps: m.service.deps,
    ...(m.service.eager ? { eager: true } : {}),
  }));
  const imports = modules.map((f) => `() => import(${JSON.stringify(f)})`).join(", ");
  // The modules by the path the build manifest knows them by: what a server render preloads for the views it drew.
  const files = JSON.stringify(modules.map(relative));
  const spec = `{ imports: [${imports}], files: ${files}, members: ${JSON.stringify(list)} }`;
  // Before the element is defined (defining upgrades the ones already in the page, which set up at once and need
  // the overlay), and again after it, for the class a hot update keeps in use.
  return {
    before: `\nconst __ekSpec_${name} = ${spec};\n__ekOverlay(${name}, __ekSpec_${name});`,
    after: `\n__ekOverlay(${name}, __ekSpec_${name});`,
  };
}

/** The modules a view's overlay loads, for the loader of a lazy element to start them with the view. */
export function overlayModules(c: ComponentInfo): string[] {
  return [...new Set(c.declared?.members.map((m) => m.module))];
}

/** The chunks that hold `modules`, and those chunks load for good, in the order they are met: what the page waits
 * for once the root asks for them. `bundle` is the build's output (only its chunks are read). */
export function chunkClosure(
  bundle: Record<string, { type: string; fileName: string; imports?: string[]; moduleIds?: string[] }>,
  modules: string[],
  key: (id: string) => string,
): string[] {
  const wanted = new Set(modules.map(key));
  const out: string[] = [];
  const add = (name: string) => {
    const chunk = bundle[name];
    if (!chunk || chunk.type !== "chunk" || out.includes(name)) return;
    out.push(name);
    for (const dep of chunk.imports ?? []) add(dep);
  };
  for (const chunk of Object.values(bundle))
    if (chunk.type === "chunk" && chunk.moduleIds?.some((id) => wanted.has(key(id.split("?")[0])))) add(chunk.fileName);
  return out;
}

/** Cut the decorator out of a class, so nothing of it reaches any other tool. */
export function eraseDecorator(project: Project, cls: ClassInfo, edits: Edit[]) {
  // Only a view with a declaration is asked, so the decorator is there.
  const decorator = decoratorOf(project, cls.node)!;
  edits.push({ pos: decorator.getStart(), end: decorator.end, text: "" });
}

/** Cut `container` out of the framework import (an `import type` compiles to nothing by itself). */
export function eraseContainerImport(source: ts.SourceFile, edits: Edit[]) {
  for (const st of source.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== "@earkeep/framework")
      continue;
    const named = st.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named) || st.importClause!.isTypeOnly) continue;
    const els = named.elements;
    const at = els.findIndex((e) => !e.isTypeOnly && (e.propertyName ?? e.name).text === "container");
    if (at < 0) continue;
    if (els.length === 1) edits.push({ pos: st.getStart(), end: st.end, text: "" });
    else if (at < els.length - 1) edits.push({ pos: els[at].getStart(), end: els[at + 1].getStart(), text: "" });
    else edits.push({ pos: els[at - 1].end, end: els[at].end, text: "" });
  }
}

/** What marks each constructing function of a file, so a test can name it: `__ekFn(backend, "key")`. */
export function fnMarkers(a: Analysis, file: string): string {
  return [...a.services.services.values()]
    .filter((s) => s.kind === "fn" && filePath(s.file) === filePath(file))
    .map((s) => `\n__ekFn(${s.name}, ${JSON.stringify(s.key)});`)
    .join("");
}

/** Every service and view, as data: for tests and stories to work out what a view reaches. */
export function manifestModule(a: Analysis, fileKey: (file: string) => string): string {
  const services = Object.fromEntries(
    [...a.services.services].map(([key, s]) => [
      key,
      { name: s.name, kind: s.kind, file: fileKey(s.file), deps: s.deps, provides: s.provides, eager: s.eager },
    ]),
  );
  const { needs } = deriveNeeds(a, false);
  const views = Object.fromEntries(
    a.components.map((c) => [
      a.viewKey(c),
      {
        name: c.cls.name,
        token: c.cls.token,
        vm: c.vmToken && !a.isExternal(c.vmToken) ? c.vmToken : null,
        declared: !!c.declared,
        children: c.templateTags.flatMap((t) => {
          const child = a.componentForTag(t, c.cls.file);
          return child && child !== c ? [a.viewKey(child)] : [];
        }),
        provides: [...new Set(c.declared?.members.map((m) => m.service.key))],
        needs: [...needs.get(c)!.keys()],
      },
    ]),
  );
  const files = Object.fromEntries([...a.services.files].map(([f, members]) => [fileKey(f), members.map((m) => m.service.key)]));
  return `export default ${JSON.stringify({ services, views, files })};`;
}

const importType = (from: string, ref: Ref | { file: string; name: string }, prefix = "") => {
  let rel = relative(dirname(from), ref.file).split("\\").join("/");
  if (!rel.startsWith(".")) rel = `./${rel}`;
  return `${prefix}import(${JSON.stringify(rel)})${"kind" in ref && ref.kind === "module" ? "" : `.${ref.name}`}`;
};

/** The registry from each decorated view to what it provides and needs, as a declaration file: `mount` and `story`
 * are typed against it. */
export function declarationsFile(a: Analysis, path: string): string {
  const entries = a.components
    .filter((c) => c.declared)
    .map((c) => {
      const d = c.declared!;
      const provides = d.provideRefs.map((r) => importType(path, r, "typeof "));
      const needs = d.needRefs.map((r) => importType(path, r));
      return `    ${JSON.stringify(a.viewKey(c))}: { view: ${importType(path, { file: c.cls.file, name: c.cls.name }, "typeof ")}; provides: [${provides.join(", ")}]; needs: [${needs.join(", ")}] };`;
    });
  return `// Generated by the Earkeep Vite plugin from the \`@container\` declarations. Do not edit.
declare module "@earkeep/framework" {
  interface ViewGraph {
${entries.join("\n")}
  }
}
export {};
`;
}

/** The path of `file` as the view in `from` imports it. */
function importPath(from: string, file: string): string {
  const rel = relative(dirname(from), file).split("\\").join("/");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

/** For each element, the `@container` line it needs: Provides as declared (nothing for a view without a declaration)
 * and the Needs derived, ready to paste. */
export function report(a: Analysis, rel: (file: string) => string): string {
  const { needs } = deriveNeeds(a, true);
  const lines: string[] = [];
  for (const c of a.components) {
    const derived = needs.get(c)!;
    if (c.kind === "ui" && !derived.size) continue;
    const provides = c.declared
      ? c.declared.provideRefs.map((r) => (r.kind === "module" ? `typeof import("${importPath(c.cls.file, r.file)}")` : `typeof ${r.name}`))
      : [];
    lines.push(`${c.cls.name} (${rel(c.cls.file)})`);
    lines.push(`  @container<[${provides.join(", ")}], [${[...derived.keys()].map(display).join(", ")}]>()`);
    for (const [t, why] of derived) lines.push(`    ${display(t)}: ${why}`);
  }
  return lines.join("\n");
}
