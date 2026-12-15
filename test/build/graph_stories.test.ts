/** Which stories draw which view or element in the graph (src/vite/graph_stories.ts), and the data the page is served. */
import { describe, it, expect, afterAll } from "vitest";
import { Project } from "../../src/vite/analyze.ts";
import { graphData, graphStories } from "../../src/vite/graph_server.ts";
import { storyLinks } from "../../src/vite/graph_stories.ts";
import { cleanup, writeProject, type Files } from "./helpers.ts";

afterAll(cleanup);

const options = { include: "src/**/*.ts", stories: "src/**/*.stories.ts", tagPrefix: "x", mode: "production" };

const files: Files = {
  "index.html": `<!doctype html><html><body><x-list></x-list></body></html>`,
  "src/badge.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Badge extends UIElement<{ label: string }> { render(p: { label: string }) { return html\`<i>\${p.label}</i>\`; } }`,
  "src/chip.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Chip extends UIElement<{ label: string }> { render(p: { label: string }) { return html\`<b>\${p.label}</b>\`; } }`,
  "src/lonely.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Lonely extends UIElement<{}> { render() { return html\`<u></u>\`; } }`,
  "src/solo.ts": `
import { UIElement, html } from "@earkeep/framework";
export class Solo extends UIElement<{}> { render() { return html\`<u></u>\`; } }`,
  "src/list.ts": `
import { UIElement, html } from "@earkeep/framework";
import "./badge";
export class List extends UIElement<{}> { render() { return html\`<x-badge label="a"></x-badge>\`; } }`,
  // A story of the list (its component), one whose template draws a chip, one through a helper and one that creates it.
  "src/list.stories.ts": `
import { List } from "./list";
import { Chip } from "./chip";
import { html } from "@earkeep/framework";
export default { title: "Components/List", component: List } satisfies { title: string; component: unknown };
export const Plain = { props: {} };
export const WithChip = { render: () => html\`<x-chip label="c"></x-chip>\` };
const helper = () => html\`<x-chip label="h"></x-chip>\`;
export const ViaHelper = { render: () => helper() };
export const Made = { render: () => document.createElement("x-badge") };
export const ByClass = { render: () => new Chip() };
export const notAStory = 1;`,
  // A host's own shape: no component, a meta object by name, tags in templates.
  "src/host/screens.stories.ts": `
import { html } from "@earkeep/framework";
const meta = { title: "Screens/Host" };
export default meta;
export const Everything = { render: () => html\`<x-badge></x-badge>\` };`,
  // Odd shapes: a shorthand component, a named function helper, statements of other kinds, a package import by unique
  // name, a relative import that is no component's file, tags nothing defines, and a createElement of a variable.
  "src/host/odd.stories.ts": `
import { html } from "@earkeep/framework";
import { Solo } from "@pkg/solo";
import { Chip } from "./not_the_chip";
const component = Solo;
export default { title: "Screens/Odd", component };
type Unused = 1;
let pending;
export const { destructured } = { destructured: 1 };
function make() { return html\`<x-unknown></x-unknown><x-chip></x-chip>\`; }
export const Made = { render: () => make() };
export const Dynamic = { render: () => document.createElement(tag) };
export const Unknown = { render: () => document.createElement("x-unknown") };
export const Ambiguous = { render: () => Missing };
export const Relative = { render: () => Chip };`,
  // Type imports and classes named as types draw nothing; `export default meta` makes no story of meta; JSX tags draw.
  "src/host/typed.stories.ts": `
import type { Chip } from "../chip";
import { Badge as Pill, type List } from "../badge";
export const meta = { title: "Screens/Typed", component: 1 };
export default meta;
export const OnlyTypes = { render: (el: Element) => el.querySelector("x-chip") as unknown as Chip | List };
export const Aliased = { render: () => Pill };`,
  "src/host/jsx.stories.tsx": `
import { Chip } from "../chip";
export default { title: "Screens/Jsx" };
export const ByTag = { render: () => <x-chip label="a" /> };
export const ByClass = { render: () => <Chip label="b" /> };`,
  "src/host/five.stories.ts": `export default function () {}
export const A = {};`,
  "src/host/five2.stories.ts": `export default 5;
export const A = {};`,
  "src/host/numbered.stories.ts": `export default { title: 42 };
export const A = {};`,
  // Not a stories module the graph can read: no title.
  "src/host/untitled.stories.ts": `
export default { component: 1 };
export const Nothing = { render: () => "<x-lonely>" };`,
};

function build(url?: (s: { file: string; title: string; name: string }) => string | null) {
  const root = writeProject(files);
  const a = new Project(root, options).analysis();
  return graphData(a, (f) => f.slice(root.length + 1), root, {
    files: "src/**/*.stories.ts{,x}",
    url: url ?? (({ title, name }) => `/g?story=${title}/${name}`),
  });
}
const stories = (g: ReturnType<typeof build>, name: string) =>
  g.nodes.find((n) => n.name === name)!.stories?.map((s) => `${s.title}/${s.name}`);

describe("the stories that draw an element", () => {
  const g = build();

  it("finds those whose component it is, those that name its class, and those whose template or createElement draws its tag (GAL-25)", () => {
    expect(stories(g, "List")).toEqual([
      "Components/List/Plain",
      "Components/List/WithChip",
      "Components/List/ViaHelper",
      "Components/List/Made",
      "Components/List/ByClass",
    ]);
    expect(stories(g, "Chip")!.filter((x) => x.startsWith("Components/"))).toEqual([
      "Components/List/WithChip",
      "Components/List/ViaHelper",
      "Components/List/ByClass",
    ]);
    expect(stories(g, "Badge")).toEqual(["Screens/Host/Everything", "Screens/Typed/Aliased", "Components/List/Made"]);
  });

  it("leaves a story of a file with no title out, and says an element has none with an empty list", () => {
    expect(stories(g, "Lonely")).toEqual([]);
    expect(g.storiesKnown).toBe(true);
  });

  it("carries the host's address for each story", () => {
    expect(g.nodes.find((n) => n.name === "Chip")!.stories!.find((s) => s.name === "WithChip")!.url).toBe(
      "/g?story=Components/List/WithChip",
    );
  });

  it("skips a story the host gives no address", () => {
    const none = build(({ name }) => (name === "Plain" ? null : `/x/${name}`));
    expect(stories(none, "List")).not.toContain("Components/List/Plain");
    expect(stories(none, "List")).toContain("Components/List/Made");
  });

  it("is left out of the data altogether when the graph does not link stories", () => {
    const root = writeProject(files);
    const plain = graphData(new Project(root, options).analysis(), (f) => f, root, null);
    expect(plain.storiesKnown).toBeUndefined();
    expect(plain.nodes.every((n) => n.stories === undefined)).toBe(true);
  });
});

describe("where the host's stories are and open", () => {
  const ref = { file: "a.stories.ts", title: "A/B", name: "C d", component: true };

  it("defaults to the stories the gallery imports and its single-story address, for a module that names a component", () => {
    const given = graphStories(undefined, "/__gallery")!;
    expect(given.files).toBeUndefined();
    expect(given.url(ref)).toBe("/__gallery?story=A%2FB%2FC%20d");
    expect(given.url({ ...ref, component: false })).toBeNull();
  });

  it("takes the host's glob and address over both", () => {
    const given = graphStories({ files: "y/*.ts", url: () => "/mine" }, null)!;
    expect(given.files).toBe("y/*.ts");
    expect(given.url(ref)).toBe("/mine");
  });

  it("is off without a gallery and an address", () => {
    expect(graphStories(undefined, null)).toBeNull();
    expect(graphStories({ files: "y/*.ts" }, null)).toBeNull();
  });

  it("finds the stories the gallery imports when no glob is given", () => {
    const root = writeProject(files);
    const g = graphData(new Project(root, options).analysis(), (f) => f, root, { url: ({ title, name }) => `/s/${title}/${name}` });
    expect(g.nodes.find((n) => n.name === "List")!.stories!.map((s) => s.name)).toContain("Plain");
  });
});

describe("odd story files", () => {
  const g = build();

  it("reads a shorthand component, helpers declared as functions, and packages and moved files by their unique class name", () => {
    expect(stories(g, "Solo")).toEqual([
      "Screens/Odd/Made",
      "Screens/Odd/Dynamic",
      "Screens/Odd/Unknown",
      "Screens/Odd/Ambiguous",
      "Screens/Odd/Relative",
    ]);
    expect(stories(g, "Chip")).toContain("Screens/Odd/Made");
    expect(stories(g, "Chip")).toContain("Screens/Odd/Relative");
  });

  it("skips type imports and types, counts an aliased import and JSX tags, and does not make a story of the meta", () => {
    expect(stories(g, "Chip")).toEqual(expect.arrayContaining(["Screens/Jsx/ByTag", "Screens/Jsx/ByClass"]));
    expect(stories(g, "Chip")!.filter((x) => x.startsWith("Screens/Typed/"))).toEqual([]);
    expect(stories(g, "Badge")).toContain("Screens/Typed/Aliased");
    expect(stories(g, "Badge")!.some((x) => x.endsWith("/meta"))).toBe(false);
  });

  it("does not count what a story merely exports, tags nothing defines, or a tag it cannot read", () => {
    expect(stories(g, "Chip")).not.toContain("Screens/Odd/Dynamic");
    expect(stories(g, "Chip")).not.toContain("Screens/Odd/Unknown");
    expect(stories(g, "Chip")).not.toContain("Screens/Odd/Ambiguous");
  });
});

describe("a tag two apps define", () => {
  it("is the one nearest the story that names it by tag", () => {
    const root = writeProject({
      "a/b.stories.ts": `import { html } from "@earkeep/framework"; export default { title: "A/B" }; export const One = { render: () => html\`<x-chip></x-chip>\` };`,
      "z/b.stories.ts": `import { html } from "@earkeep/framework"; export default { title: "Z/B" }; export const One = { render: () => html\`<x-chip></x-chip>\` };`,
    });
    const drawable = (dir: string) => ({ token: `${dir}#Chip`, tag: "x-chip", name: "Chip", file: `${root}/${dir}/chip.ts` });
    const links = storyLinks(root, `${root}/{a,z}/b.stories.ts`.replace(`${root}/`, ""), (s) => s.title, [drawable("a"), drawable("z")]);
    expect(links.get("a#Chip")?.map((s) => s.title)).toEqual(["A/B"]);
    expect(links.get("z#Chip")?.map((s) => s.title)).toEqual(["Z/B"]);
  });
});
