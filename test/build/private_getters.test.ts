/** A getter that reads only `#` fields is never worked out again (BLD-22, RX-19). */
import { describe, it, expect, afterAll } from "vitest";
import { Project } from "../../src/vite/analyze.ts";
import { writeProject, cleanup } from "./helpers.ts";
import type { Checks } from "../../src/vite/types.ts";

afterAll(cleanup);

const options = { include: "src/**/*.ts", stories: "src/**/*.stories.ts", tagPrefix: "x", mode: "production" };

function analyze(body: string, checks?: Partial<Checks>) {
  const root = writeProject({
    "index.html": `<!doctype html><html><body></body></html>`,
    "src/model.ts": `export class Model {\n  tracked = 0;\n  ${body}\n}`,
  });
  const analysis = new Project(root, { ...options, checks }).analysis();
  return { errors: analysis.errors.filter((e) => e.includes("BLD-22")), warnings: analysis.warnings.filter((w) => w.includes("BLD-22")) };
}

describe("BLD-22: a getter that reads only # fields", () => {
  it("names the class, the getter, the field and the fix", () => {
    const { errors } = analyze(`#key = ""; get keyInput() { return this.#key; } set keyInput(v: string) { this.#key = v; }`);
    expect(errors).toEqual([
      expect.stringMatching(/Model\.keyInput \(src\/model\.ts:3\) reads only #key.*cannot be observed.*TypeScript private instead of #/),
    ]);
  });

  it("lists every field it reads, once each", () => {
    const { errors } = analyze(`#a: string | null = null; #b = 1; #c = 1; set(v: number) { this.#a = "x"; this.#b++; --this.#c; }
  get both() { return this.#a ?? this.#b + this.#b + this.#c; }`);
    expect(errors).toEqual([expect.stringMatching(/reads only #a, #b, #c, which.*Declare them with TypeScript private/)]);
  });

  it("accepts a getter that also reads a tracked field", () => {
    expect(analyze(`#a = 1; w() { this.#a = 2; } get both() { return this.tracked + this.#a; }`).errors).toEqual([]);
  });

  it.each([
    ["a call", `#a = 1; w() { this.#a = 2; } get g() { return String(this.#a); }`],
    ["a method of this", `#a = 1; w() { this.#a = 2; } m() { return 1; } get g() { return this.#a + this.m(); }`],
    ["a property of the field", `#a = "x"; w() { this.#a = "y"; } get g() { return this.#a.length; }`],
    ["an element access", `#a = 1; w() { this.#a = 2; } get g() { return [1][this.#a]; }`],
    ["a new expression", `#a = 1; w() { this.#a = 2; } get g() { return new Date(this.#a); }`],
    ["a tagged template", `#a = 1; w() { this.#a = 2; } get g() { return String.raw\`\${this.#a}\`; }`],
    ["a function in the body", `#a = 1; w() { this.#a = 2; } get g() { return (() => this.#a)(); }`],
    ["this itself", `#a = 1; w() { this.#a = 2; } get g() { return this === undefined ? this.#a : 0; }`],
    ["no # field", `get g() { return 1; }`],
    ["a static getter", `static #s = 1; static w() { this.#s = 2; } static get g() { return this.#s; }`],
    ["a private getter", `#a = 1; w() { this.#a = 2; } get #g() { return this.#a; }`],
  ])("accepts %s", (_name, body) => {
    expect(analyze(body).errors).toEqual([]);
  });

  it("accepts a # field only the constructor and its initializer set: a constant, which a cached getter reads right", () => {
    expect(analyze(`#id: string; constructor(id: string) { this.#id = id; } get id() { return this.#id; }`).errors).toEqual([]);
    expect(analyze(`#id = "a"; get id() { return this.#id; }`).errors).toEqual([]);
  });

  it("reports a field written by a method with a compound assignment", () => {
    expect(analyze(`#n = 0; get n() { return this.#n; } add() { this.#n += 1; }`).errors).toHaveLength(1);
  });

  it("accepts a getter over a private accessor, which reads what the accessor reads", () => {
    expect(
      analyze(
        `get #inner() { return this.tracked; } set #inner(v: number) { this.tracked = v; } get outer() { return this.#inner; } w() { this.#inner = 1; }`,
      ).errors,
    ).toEqual([]);
  });

  it("leaves an element alone: its getters are plain, not cached", () => {
    const root = writeProject({
      "index.html": `<!doctype html><html><body></body></html>`,
      "src/box.ts": `import { UIElement, html } from "@earkeep/framework";
export class Box extends UIElement<{}> { #k = ""; set(v: string) { this.#k = v; } get k() { return this.#k; } render() { return html\`\`; } }`,
    });
    expect(new Project(root, options).analysis().errors.filter((e) => e.includes("BLD-22"))).toEqual([]);
  });

  it("leaves a class that extends a class outside the scan alone: the plugin does not make it observable", () => {
    expect(analyze(`#k = ""; set(v: string) { this.#k = v; } get k() { return this.#k; }`).errors).toHaveLength(1);
    const root = writeProject({
      "index.html": `<!doctype html><html><body></body></html>`,
      "src/fail.ts": `export class Fail extends Error { #k = ""; set(v: string) { this.#k = v; } get k() { return this.#k; } }`,
    });
    expect(new Project(root, options).analysis().errors.filter((e) => e.includes("BLD-22"))).toEqual([]);
  });

  it("reports a reassigned field that holds an object or an array, read whole or tested", () => {
    expect(
      analyze(`#items: string[] = []; load(r: string[]) { this.#items = r; } get items() { return this.#items; }`).errors,
    ).toHaveLength(1);
    expect(
      analyze(`#c: { n: number } | null = null; open() { this.#c = { n: 1 }; } get writing() { return this.#c !== null; }`).errors,
    ).toHaveLength(1);
  });

  it("sees a write from a callback the constructor or an initializer sets up, and from destructuring", () => {
    const g = `get g() { return this.#a; }`;
    expect(
      analyze(`#a = 0; constructor(api: { on(f: (v: number) => void): void }) { api.on((v) => { this.#a = v; }); } ${g}`).errors,
    ).toHaveLength(1);
    expect(analyze(`#a = 0; #cb = () => { this.#a = 1; }; ${g}`).errors).toHaveLength(1);
    expect(analyze(`#a = 0; #b = 0; w(p: number[]) { [this.#a, this.#b] = p; } ${g}`).errors).toHaveLength(1);
    expect(analyze(`#a = 0; w(p: { x: number }) { ({ x: this.#a } = p); } ${g}`).errors).toHaveLength(1);
    expect(analyze(`#a = 0; #b = 0; w(p: number[]) { [...[(this.#a as number)!]] = p; } ${g}`).errors).toHaveLength(1);
    expect(
      analyze(`#a = 0; w(p: { x: number[] }) { ({ ...(this as any).q } = p); ({ y: (this.#a) } = { y: 1 }); } ${g}`).errors,
    ).toHaveLength(1);
  });

  it("sees a write by a for loop, and next to targets that are no # field", () => {
    const g = `get g() { return this.#a; }`;
    expect(analyze(`#a = 0; w(p: number[]) { for (this.#a of p); } ${g}`).errors).toHaveLength(1);
    expect(analyze(`#a = ""; w(p: object) { for (this.#a in p); } ${g}`).errors).toHaveLength(1);
    expect(analyze(`#a = 0; w(p: number[]) { let x = 0; [x, <number>this.#a] = p; void x; } ${g}`).errors).toHaveLength(1);
  });

  it("does not take a nested class's own # write for the outer class's", () => {
    expect(analyze(`#a = 0; get g() { return this.#a; } n() { return class { #a = 0; w() { this.#a = 1; } }; }`).errors).toEqual([]);
  });

  it("accepts a getter with no body", () => {
    const root = writeProject({
      "index.html": `<!doctype html><html><body></body></html>`,
      "src/model.ts": `export abstract class Model { abstract get g(): number; }`,
    });
    expect(new Project(root, options).analysis().errors).toEqual([]);
  });

  it("reports as a warning, or not at all, when the check says so", () => {
    const body = `#a = 1; w() { this.#a = 2; } get g() { return this.#a; }`;
    expect(analyze(body, { privateGetters: "warn" })).toEqual({ errors: [], warnings: [expect.stringContaining("Model.g")] });
    expect(analyze(body, { privateGetters: "off" })).toEqual({ errors: [], warnings: [] });
  });
});
