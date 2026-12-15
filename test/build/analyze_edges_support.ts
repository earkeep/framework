/** The projects and helpers the analyze_edges tests share. */
import { Project } from "../../src/vite/analyze.ts";
import { writeProject, type Files } from "./helpers.ts";

export const options = { include: "src/**/*.ts", stories: "src/**/*.stories.ts", tagPrefix: "x", mode: "production" };

export const view = (name: string, vm: string, body = "", decorated = false) => `
import { ${decorated ? "container, " : ""}ViewElement, html } from "@earkeep/framework";
${decorated ? `import type { ${vm} as Impl } from "./${vm}";` : ""}
export interface ${vm} { readonly text: string }
${decorated ? "@container<[typeof Impl], []>()" : ""}
export class ${name} extends ViewElement<${vm}> {
  render(vm: ${vm}) { return html\`<p>\${vm.text}</p>${body}\`; }
}`;

export const base: Files = {
  "index.html": `<!doctype html><html><body><x-hello-app></x-hello-app></body></html>`,
  "src/HelloApp.ts": view("HelloApp", "HelloAppViewModel", "", true),
  "src/HelloAppViewModel.ts": `
import type { HelloAppViewModel as ViewModel } from "./HelloApp";
export class HelloAppViewModel implements ViewModel { text = "hello"; }`,
};

export function analyze(files: Files, drop: string[] = []) {
  const all = { ...base, ...files };
  for (const d of drop) delete all[d];
  const root = writeProject(all);
  const project = new Project(root, options);
  return { root, project, analysis: project.analysis() };
}
