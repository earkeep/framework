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

  describe("what runs while the class is built", () => {
    const g = `get total() { return this.#total; }`;
    it.each([
      ["a forEach callback", `#total = 0; constructor(rows: { n: number }[]) { rows.forEach((r) => { this.#total += r.n; }); } ${g}`],
      ["a map callback", `#total = 0; constructor(rows: number[]) { rows.map((r) => (this.#total += r)); } ${g}`],
      [
        "a reduce callback",
        `#total = 0; constructor(rows: number[]) { rows.reduce((a, r) => { this.#total = a + r; return a; }, 0); } ${g}`,
      ],
      ["a Map's forEach", `#total = 0; constructor(m: Map<string, number>) { m.forEach((v) => { this.#total += v; }); } ${g}`],
      ["a Promise executor", `#total = 0; #p = new Promise<void>((done) => { this.#total = 1; done(); }); ${g}`],
      ["a function called where it stands", `#total = 0; constructor() { (() => { this.#total = 1; })(); } ${g}`],
      ["a private method only the constructor calls", `#total = 0; constructor() { this.#reset(); } #reset() { this.#total = 1; } ${g}`],
      [
        "a TypeScript private method only the constructor calls",
        `#total = 0; constructor() { this.reset(); } private reset() { this.#total = 1; } ${g}`,
      ],
      [
        "an instance method only the constructor calls, beside a static one of the same name",
        `#total = 0; constructor() { this.reset(); } private reset() { this.#total = 1; } private static reset() {} static s = this.reset(); ${g}`,
      ],
      ["a method only an initializer calls", `#total = 0; #seed = this.reset(); private reset() { this.#total = 1; return 1; } ${g}`],
      [
        "a method only another such method calls",
        `#total = 0; constructor() { this.a(); } private a() { this.b(); } private b() { this.#total = 1; } ${g}`,
      ],
    ])("accepts %s", (_name, body) => {
      expect(analyze(body).errors).toEqual([]);
    });

    it.each([
      [
        "the same forEach callback in a method",
        `#total = 0; load(rows: { n: number }[]) { rows.forEach((r) => { this.#total += r.n; }); } ${g}`,
      ],
      ["a callback kept for later", `#total = 0; constructor(on: (f: () => void) => void) { on(() => { this.#total = 1; }); } ${g}`],
      ["a timer callback", `#total = 0; constructor() { setTimeout(() => { this.#total = 1; }); } ${g}`],
      ["a Promise made with no arguments, and a method that writes", `#total = 0; #p = new Promise; w() { this.#total = 1; } ${g}`],
      [
        "an async function started by the constructor",
        `#total = 0; constructor() { void (async () => { this.#total = await Promise.resolve(1); })(); } ${g}`,
      ],
      [
        "an async callback to forEach",
        `#total = 0; constructor(r: number[]) { r.forEach(async (x) => { await 0; this.#total = x; }); } ${g}`,
      ],
      ["an async Promise executor", `#total = 0; #p = new Promise(async (done) => { await 0; this.#total = 1; done(1); }); ${g}`],
      [
        "an async method the constructor starts",
        `#total = 0; constructor() { void this.#load(); } async #load() { this.#total = await Promise.resolve(1); } ${g}`,
      ],
      [
        "a generator method the constructor keeps",
        `#total = 0; #it = this.gen(); private *gen() { yield 1; this.#total = 2; } step() { this.#it.next(); } ${g}`,
      ],
      [
        "a method bound in the constructor",
        `#total = 0; constructor(on: (f: () => void) => void) { on(this.bump.bind(this)); } private bump() { this.#total += 1; } ${g}`,
      ],
      [
        "a method stored by the constructor",
        `#total = 0; #h: (() => void) | undefined; constructor() { this.#h = this.bump; } private bump() { this.#total += 1; } fire() { this.#h?.(); } ${g}`,
      ],
      [
        "a method called on another instance",
        `#total = 0; constructor() { this.#reset(); } #reset() { this.#total = 1; } add(o: Model) { o.#reset(); } ${g}`,
      ],
      [
        "a method called by name from a string",
        `#total = 0; constructor() { this.reset(); } private reset() { this.#total = 1; } again() { this["reset"](); } ${g}`,
      ],
      [
        "a method the constructor and another member call",
        `#total = 0; constructor() { this.reset(); } private reset() { this.#total = 1; } again() { this.reset(); } ${g}`,
      ],
      [
        "a private method that is handed out",
        `#total = 0; constructor() { this.#reset(); } #reset() { this.#total = 1; } get r() { return this.#reset; } ${g}`,
      ],
    ])("reports %s", (_name, body) => {
      expect(analyze(body).errors.length).toBeGreaterThan(0);
    });
  });

  describe("lazy initialization in the getter", () => {
    it("accepts a getter whose only write is its own ??=, ||= or &&=", () => {
      expect(analyze(`#d: { a: number } | undefined; get defaults() { return (this.#d ??= { a: 1 }); }`).errors).toEqual([]);
      expect(analyze(`#id = 0; get id() { return (this.#id ||= 1); }`).errors).toEqual([]);
      expect(analyze(`#id = 1; get id() { return (this.#id &&= 2); }`).errors).toEqual([]);
    });

    it("reports it when another member writes the field, or the getter writes it plainly", () => {
      expect(analyze(`#d = 0; get d() { return (this.#d ??= 1); } reset() { this.#d = 0; }`).errors).toHaveLength(1);
      expect(analyze(`#d = 0; get d() { return (this.#d = 1); }`).errors).toHaveLength(1);
      expect(analyze(`#d = 0; get d() { return (this.#d ??= 1); } get other() { return this.#d; }`).errors).toHaveLength(1);
    });
  });

  it("does not report a getter that reaches into a # array or object, or one only mutated in place", () => {
    expect(analyze(`#items: string[] = []; load(r: string[]) { this.#items = r; } get n() { return this.#items.length; }`).errors).toEqual(
      [],
    );
    expect(analyze(`#items: string[] = []; add(x: string) { this.#items.push(x); } get items() { return this.#items; }`).errors).toEqual(
      [],
    );
  });

  it("checks the classes the plugin instruments, stories and tests among them", () => {
    const root = writeProject({
      "index.html": `<!doctype html><html><body></body></html>`,
      "src/box.stories.ts": `export class Fixture { #k = ""; set(v: string) { this.#k = v; } get k() { return this.#k; } }`,
    });
    expect(new Project(root, options).analysis().errors.filter((e) => e.includes("BLD-22"))).toHaveLength(1);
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
