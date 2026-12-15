/** The projects and helpers the view_model_use tests share. */
import { Project } from "../../src/vite/analyze.ts";
import { framework, writeProject, type Files } from "./helpers.ts";

export const options = { include: "src/**/*.ts", stories: "src/**/*.stories.ts", tagPrefix: "x", mode: "production" };

export interface Setup {
  /** Members of `MainViewModel`. */
  vm: string;
  /** Members of `MainView`'s class body. */
  body: string;
  /** Other files. */
  extra?: Files;
  /** Lines before the interface. */
  head?: string;
  /** `extends …` for the interface. */
  ext?: string;
  /** What the view extends. */
  base?: string;
}

/** One view, `MainView`, in src/main.ts, over the interface and the class body given. */
export function run({ vm, body, extra = {}, head = "", ext = "", base = "ViewElement<MainViewModel>" }: Setup) {
  const root = writeProject({
    "index.html": `<!doctype html><html><body><x-main></x-main></body></html>`,
    "src/main.ts": `
import { container, ViewElement, html } from "@earkeep/framework";
${head}
export interface MainViewModel ${ext} { ${vm} }
@container<[], []>()
export class MainView extends ${base} {
  ${body}
}`,
    ...extra,
  });
  const analysis = new Project(root, options).analysis();
  const use = analysis.viewModelUse.find((u) => u.view.cls.name === "MainView")!;
  return { analysis, use, errors: analysis.errors.filter((e) => /MainViewModel\.|whole MainViewModel/.test(e)) };
}

/** A project that resolves the framework's types, which `this.vm` needs: it is the getter `ViewElement` declares. */
export const typed: Files = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      experimentalDecorators: true,
      paths: { "@earkeep/framework": [`${framework}index.ts`], "@earkeep/framework/*": [`${framework}*.ts`] },
    },
  }),
};
