/**
 * The doc's examples of the resumable render as the server writes them (the exact markup and scripts that
 * `test/ssr/resume_examples.test.ts` pins), and an iframe that parses a page the way a browser does: a head bootstrap, then
 * chunks of the body with the chance to change the page between them.
 */
import { bootstrap } from "../../../src/resume/bootstrap.ts";
import { defineTables, fnv1a } from "../../../src/resume/wire.ts";

/** The tables of the examples (docs: the examples of the resumable render), build id 7. */
export const tables = defineTables({
  v: 7,
  tags: [
    "ek-hello",
    "ek-link",
    "ek-pin",
    "ek-summary",
    "ek-panel",
    "ek-files-list",
    "ek-card",
    "ek-table",
    "ek-note",
    "ek-inert",
    "ek-broken",
    "ek-check",
    "ek-skip",
    "ek-ref",
    "ek-spread",
    "ek-choices",
    "ek-global",
    "ek-stop",
    "ek-titled",
    "ek-field",
    "ek-expando",
    "ek-spread-field",
    "ek-events",
    "ek-shadow-change",
    "ek-stop-out",
    "ek-self",
    "ek-img",
    "ek-wheel",
    "ek-self-host",
    "ek-self-slot",
    "ek-slot-self",
    "ek-rows",
    "ek-closed",
    "ek-dropdown",
    "ek-both",
    "ek-shortcut",
    "ek-second",
    "ek-resizer",
    "ek-fails",
    "ek-stopper",
    "ek-scroll-doc",
    "ek-scroll-win",
    "ek-menu",
    "ek-capdoc",
    "ek-capclick",
    "ek-preventclick",
    "ek-ord-a",
    "ek-ord-b",
    "ek-nest-out",
    "ek-nest-in",
    "ek-wrap",
    "ek-leaf",
    "ek-redispatch",
    "ek-nest-shadow",
    "ek-trap",
    "ek-stopdoc",
    "ek-imm",
    "ek-two",
    "ek-wrap-shadow",
    "ek-stopleaf",
    "ek-plainwrap",
    "ek-onceleaf",
    "ek-oncewrap",
    "ek-slowkey",
    "ek-nester",
    "ek-qhost",
    "ek-preventself",
  ],
});

export const inBrowser = !navigator.userAgent.includes("HappyDOM");

export const script = (json: object) => `<script type="application/earkeep+json">${JSON.stringify(json)}</script>`;

const HELLO = { v: 7, c: 0, s: 4111221743, p: [{ k: 0, a: [0], g: 0, f: 0 }] };
export const hello = (name = "Ada") => `<ek-hello><p>${name}</p>${script(HELLO)}</ek-hello>`;
export const link = () =>
  `<ek-link><a class="link" href="/docs">Docs</a>${script({ v: 7, c: 1, s: 3826002220, p: [{ k: 1, a: [0] }] })}</ek-link>`;
export const pin = () =>
  `<ek-pin><form><button>Pin</button></form>${script({
    v: 7,
    c: 2,
    s: 630434245,
    p: [
      { k: 3, a: [0], n: 3, e: 1 },
      { k: 3, a: [0, 0], n: 0 },
    ],
  })}</ek-pin>`;
/** A host whose template binds two events beyond the ten, which a build lists (`BuildTables.events`): `dblclick` and `pick`. */
export const EVENTS_OF_BUILD = ["dblclick", "load", "pick", "wheel", "mousemove", "resize", "scroll"];
export const events = () =>
  `<ek-events><p>x</p>${script({
    v: 7,
    c: 22,
    s: 4111221743,
    p: [
      { k: 3, a: [0], n: 10 },
      { k: 3, a: [0], n: 12 },
    ],
    t: [10, 12],
  })}</ek-events>`;
const part = (c: number, tags: string, p: object[], t?: number[]) => script({ v: 7, c, s: fnv1a(tags), p, ...(t ? { t } : {}) });
/** A change inside a shadow root: the event stops at the root, so the bootstrap listens on the root. */
export const shadowChange = () =>
  `<ek-shadow-change><template shadowrootmode="open"><input></template>${part(23, "input", [{ k: 3, a: [-1, 0], n: 2 }])}</ek-shadow-change>`;
/** A `.stop` (e bit 2): the bootstrap stops the visitor's own event, which the replay then sends through the handlers. */
export const stopper = () =>
  `<ek-stop-out><section><button>Go</button></section>${part(24, "section,button", [
    { k: 3, a: [0], n: 0 },
    { k: 3, a: [0, 0], n: 0, e: 2 },
  ])}</ek-stop-out>`;
/** A `.prevent.self` (e bits 1 and 4): prevented only when the target is the element itself. */
export const selfPrevent = () => `<ek-self><div><a href="#x">x</a></div>${part(25, "div,a", [{ k: 3, a: [0], n: 0, e: 5 }])}</ek-self>`;
/** A `load` event, which only a listener on the document hears (its path leaves out the window). */
export const image = () =>
  `<ek-img><img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==">${part(26, "img", [{ k: 3, a: [0], n: 11 }], [11])}</ek-img>`;
/** A `.prevent` on a wheel, which a window or document listener cannot prevent unless it is not passive. */
export const wheel = () => `<ek-wheel><p>x</p>${part(27, "p", [{ k: 3, a: [0], n: 13, e: 1 }], [13])}</ek-wheel>`;
/** A `.stop.self` on a shadow host (e 6): a click from inside the host's root has the host as its target at the document. */
export const selfHost = () =>
  `<ek-self-host><ek-shadow-change><template shadowrootmode="open"><button>b</button></template></ek-shadow-change>${part(28, "ek-shadow-change", [{ k: 3, a: [0], n: 0, e: 6 }])}</ek-self-host>`;
/** The same host with an image its template does not bind `load` on: no `t`, so the image's load is not for it. */
export const plainImage = () =>
  `<ek-img><img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==">${part(26, "img", [])}</ek-img>`;
/** A `.prevent.self` (e 5) on a component whose light child is slotted into its shadow root: a click on that child is not the component's own. */
export const selfSlot = () =>
  `<ek-self-slot><ek-shadow-change><template shadowrootmode="open"><button>b</button><slot></slot></template><a href="#x">x</a></ek-shadow-change>${part(29, "ek-shadow-change", [{ k: 3, a: [0], n: 0, e: 5 }])}</ek-self-slot>`;
/** A `.prevent.self` on a `<slot>` of a component's own shadow root: a click on what is slotted into it is not the slot's. */
export const slotSelf = () =>
  `<ek-slot-self><template shadowrootmode="open"><slot></slot></template><a href="#x">x</a>${part(30, "slot,a", [{ k: 3, a: [-1, 0], n: 0, e: 5 }])}</ek-slot-self>`;
/** Rows a template wrote directly in a table: the writer puts them in a tbody, a parser would, and the range says so (b). */
export const rows = () =>
  `<ek-rows><table><tbody><tr><td>notes.md</td></tr><tr><td>todo.md</td></tr></tbody></table>${script({
    v: 7,
    c: 31,
    s: fnv1a("table,tbody,tr,td,tr,td"),
    p: [{ k: 4, a: [0, 0], b: 1, r: 0, m: 2, y: [4128222293, 218736696], q: [{ k: 0, a: [0, 0], g: 0, f: 0 }] }],
  })}</ek-rows>`;
/** A closed shadow root: its parts are in `o`, the host wakes on load, and the signature covers its light children only (none here). */
export const closed = (entry: string) =>
  `<ek-closed wake="load"><template shadowrootmode="closed"><h3 data-server>notes.md</h3><ek-hello wake="load"><p>Ada</p>${script({ v: 7, c: 0, s: 4111221743, p: [{ k: 0, a: [0], g: 0, f: 0 }] })}</ek-hello><div><section><template shadowrootmode="open"><i></i></template></section></div></template>${script(
    {
      v: 7,
      c: 32,
      s: fnv1a(""),
      p: [],
      o: [{ k: 0, a: [0], g: 0, f: 0 }],
    },
  )}</ek-closed><script type="module" src="${entry}"></script>`;
export const summary = () =>
  `<ek-summary><h2>Hello Ada, you have 2 files</h2>${script({
    v: 7,
    c: 3,
    s: 2403021823,
    p: [
      { k: 0, a: [0], g: 0, f: 6, l: 3 },
      { k: 0, a: [0], g: 0, f: 20, l: 1 },
    ],
  })}</ek-summary>`;
export const panel = (open = true) =>
  open
    ? `<ek-panel><section><div class="panel">Hi</div></section>${script({
        v: 7,
        c: 4,
        s: 10880555,
        p: [{ k: 5, a: [0], r: 0, m: 1, q: [{ k: 0, a: [0], g: 0, f: 0 }] }],
      })}</ek-panel>`
    : `<ek-panel closed><section></section>${script({ v: 7, c: 4, s: 4242345164, p: [{ k: 5, a: [0], r: 0, m: 0 }] })}</ek-panel>`;
export const filesList = () =>
  `<ek-files-list><ul><li>notes.md</li><li>todo.md</li></ul>${script({
    v: 7,
    c: 5,
    s: 4210671330,
    p: [{ k: 4, a: [0], r: 0, m: 2, y: [4128222293, 218736696], q: [{ k: 0, a: [0], g: 0, f: 0 }] }],
  })}</ek-files-list>`;
export const nested = () =>
  `<ek-files-list nested><ul><li><ek-pin><button>Pin</button>${script({
    v: 7,
    c: 2,
    s: 1135768689,
    p: [{ k: 3, a: [0], n: 0 }],
  })}</ek-pin></li></ul>${script({ v: 7, c: 5, s: 625946559, p: [{ k: 2, a: [0, 0, 0] }] })}</ek-files-list>`;
export const card = () =>
  `<ek-card><template shadowrootmode="open"><style data-earkeep-style>h3{margin:0}</style><h3>Notes</h3><slot></slot></template>Light text${script(
    { v: 7, c: 6, s: 461981785, p: [{ k: 0, a: [-1, 1], g: 0, f: 0 }] },
  )}</ek-card>`;
export const table = () =>
  `<ek-table><table><tbody><tr><td>7</td></tr></tbody></table>${script({
    v: 7,
    c: 7,
    s: 1377511017,
    p: [{ k: 0, a: [0, 0, 0, 0], g: 0, f: 0 }],
  })}</ek-table>`;

/** What the iframe's window holds for the bootstrap's `wake`: the events it imported the runtime for. */
export interface Woken {
  type: string;
  path: number;
}

export interface Parsed {
  win: Window & typeof globalThis & { __woken: Woken[] };
  doc: Document;
  /** The errors and rejections nothing handled in the page. */
  errors: string[];
  /** The bootstrap's registry. */
  registry: WeakMap<object, unknown>;
  /** Write another chunk of the body, and let the observer run. */
  write(chunk: string): Promise<void>;
  /** End the document: DOMContentLoaded and load. */
  close(): Promise<void>;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A page being parsed in an iframe: the head holds the bootstrap (its runtime a module that records the wakes in `__woken`),
 * and the body is written chunk by chunk with a task between them, as a network would deliver it.
 */
export async function parsing(options: { bootstrap?: boolean; entry?: string; events?: string[] } = {}): Promise<Parsed> {
  // The initial document of an iframe is replaced by a navigation that has not finished yet: wait for the one that stays.
  const frame = document.createElement("iframe");
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  frame.src = "about:blank";
  document.body.append(frame);
  await loaded;
  const errors: string[] = [];
  const entry = options.entry ?? `data:text/javascript,export const wake=(e,p)=>self.__woken.push({type:e.type,path:p.length})`;
  frame.contentDocument!.open();
  frame.contentDocument!.write(
    `<!doctype html><html><head>${options.bootstrap === false ? "" : `<script>${bootstrap(entry, options.events)}</script>`}</head><body>`,
  );
  // Opening the document gives the frame its window and document: these are the ones to hold.
  const win = frame.contentWindow as Parsed["win"];
  const doc = frame.contentDocument!;
  win.__woken = [];
  win.addEventListener("error", (e) => errors.push(e.message));
  win.addEventListener("unhandledrejection", (e) => errors.push(String(e.reason)));
  await tick();
  const registry = (win as unknown as Record<symbol, WeakMap<object, unknown>>)[Symbol.for("earkeep.resume")];
  return {
    win,
    doc,
    errors,
    registry,
    async write(chunk) {
      doc.write(chunk);
      await tick();
    },
    async close() {
      doc.close();
      await tick();
      await tick();
    },
  };
}

/** A host with only listeners of the document or the window: the record lists them under `d`, and no part. */
const global = (tag: string, c: number, inner: string, tags: string, d: object[], p: object[] = []) =>
  `<${tag}>${inner}${script({ v: 7, c, s: fnv1a(tags), p, d })}</${tag}>`;
/** A click-outside menu: `@document:click`. */
export const dropdown = () => global("ek-dropdown", 33, "<div><button>Menu</button></div>", "div,button", [{ n: 0 }]);
/** A click on its button has the element's own handler and every kind of global one: the capture ones are the same entries as the others. */
export const both = () =>
  global(
    "ek-both",
    34,
    "<section><button>Go</button></section>",
    "section,button",
    [{ n: 0, w: 1 }, { n: 0 }],
    [{ k: 3, a: [0, 0], n: 0 }],
  );
/** A shortcut: `@window:keydown.prevent`. */
export const shortcut = () => global("ek-shortcut", 35, "<p>x</p>", "p", [{ n: 4, w: 1, e: 1 }]);
/** A second host with `@document:click` and `@document:keyup`, and the first's `@document:keyup` too: the order hosts are woken in. */
export const second = () => global("ek-second", 36, "<p>second</p>", "p", [{ n: 0 }, { n: 5 }]);
export const dropdownKeyup = () => global("ek-dropdown", 33, "<div><button>Menu</button></div>", "div,button", [{ n: 0 }, { n: 5 }]);
/** A window `resize`, the build's own event number 5 after the ten. */
export const resizer = () => global("ek-resizer", 37, "<p>x</p>", "p", [{ n: 15, w: 1 }]);
export const fails = () => global("ek-fails", 38, "<p>x</p>", "p", [{ n: 0 }]);
/** A stop in a document's capture listener, and one in a document's bubble listener. */
export const stopper_ = () =>
  global(
    "ek-stopper",
    39,
    "<section><button>Go</button></section>",
    "section,button",
    [{ n: 0 }, { n: 0, w: 1 }, { n: 5 }, { n: 5, w: 1 }],
    [{ k: 3, a: [0, 0], n: 0 }],
  );
export const scrollDoc = () => global("ek-scroll-doc", 40, "<p>x</p>", "p", [{ n: 16 }]);
export const scrollWin = () => global("ek-scroll-win", 41, "<p>x</p>", "p", [{ n: 16, w: 1 }]);
/** A host whose element never takes over its drawing: the wake gives up on it and it has no listener to call. */
export const inertGlobal = () => global("ek-inert", 9, "<p>x</p>", "p", [{ n: 0 }]);
export const menu = () => global("ek-menu", 42, "<div>Menu</div>", "div", [{ n: 0 }], [{ k: 3, a: [0], n: 0 }]);

/** A capture listener of the document (`c`), one with a `.prevent` in the capture phase, and one with it in the bubble phase. */
export const capdoc = () => global("ek-capdoc", 43, "<p>x</p>", "p", [{ n: 16, c: 1 }]);
export const capclick = () => global("ek-capclick", 44, "<p>x</p>", "p", [{ n: 0, c: 1, e: 1 }]);
export const preventclick = () => global("ek-preventclick", 45, "<p>x</p>", "p", [{ n: 0, e: 1 }]);
export const ordA = () => global("ek-ord-a", 46, "<p>a</p>", "p", [{ n: 0 }]);
export const ordB = () => global("ek-ord-b", 47, "<p>b</p>", "p", [{ n: 0 }]);
/** An outer host with a listener of the document, around an inner one that has one too: in the light DOM, and in a shadow root. */
const inner = () => global("ek-nest-in", 49, "<p>x</p>", "p", [{ n: 0 }]);
export const nestedLight = () => global("ek-nest-out", 48, `<div>${inner()}</div>`, "div,ek-nest-in", [{ n: 0 }]);
export const nestedShadow = () =>
  `<ek-nest-shadow><template shadowrootmode="open"><div>${inner()}</div></template>${script({
    v: 7,
    c: 53,
    s: fnv1a("div,ek-nest-in"),
    p: [],
    d: [{ n: 0 }],
  })}</ek-nest-shadow>`;
/** An awake-to-be ancestor with a `.stop` on its div, around a leaf host with a click handler. */
export const wrap = () =>
  `<ek-wrap><div><ek-leaf><button>Leaf</button>${script({ v: 7, c: 51, s: fnv1a("button"), p: [{ k: 3, a: [0], n: 0 }] })}</ek-leaf></div>${script(
    {
      v: 7,
      c: 50,
      s: fnv1a("div,ek-leaf"),
      p: [{ k: 3, a: [0], n: 0, e: 2 }],
    },
  )}</ek-wrap>`;
export const redispatching = () => global("ek-redispatch", 52, "<p>x</p>", "p", [{ n: 0 }]);
export const trap = () => global("ek-trap", 54, "<p>x</p>", "p", [{ n: 5, w: 1, c: 1 }]);
export const stopdoc = () => global("ek-stopdoc", 55, "<p>x</p>", "p", [{ n: 0 }]);
export const imm = () => global("ek-imm", 56, "<p>x</p>", "p", [{ n: 5 }]);
export const two = () => global("ek-two", 57, "<p>x</p>", "p", [{ n: 4 }, { n: 4, w: 1, e: 1 }]);
/** A sleeping ancestor with a `.stop` on its div, around a leaf host that wakes on load and is awake when the visitor clicks it. */
export const wrapOverAwake = () => wrap().replace("<ek-leaf>", '<ek-leaf wake="load">');
/** The same with the ancestor's shadow root around the leaf. */
export const wrapShadow = () =>
  `<ek-wrap-shadow><template shadowrootmode="open"><div><ek-leaf wake="load"><button>Leaf</button>${script({ v: 7, c: 51, s: fnv1a("button"), p: [{ k: 3, a: [0], n: 0 }] })}</ek-leaf></div></template>${script(
    { v: 7, c: 58, s: fnv1a("div,ek-leaf"), p: [{ k: 3, a: [-1, 0], n: 0, e: 2 }] },
  )}</ek-wrap-shadow>`;
/** A sleeping ancestor with a plain `@click` on its div, around an awake leaf whose button handler stops the click itself. */
export const plainWrapOverStopLeaf = () =>
  `<ek-plainwrap><div><ek-stopleaf wake="load"><div><button>Leaf</button></div>${script({
    v: 7,
    c: 59,
    s: fnv1a("div,button"),
    p: [
      { k: 3, a: [0], n: 0 },
      { k: 3, a: [0, 0], n: 0 },
    ],
  })}</ek-stopleaf></div>${script({ v: 7, c: 60, s: fnv1a("div,ek-stopleaf"), p: [{ k: 3, a: [0], n: 0 }] })}</ek-plainwrap>`;
/** A sleeping ancestor with a plain `@click` on its div, around an awake leaf whose `@click.stop` handler is gone (null) once it has run. */
export const onceWrap = () =>
  `<ek-oncewrap><div><ek-onceleaf wake="load"><button>Leaf</button>${script({
    v: 7,
    c: 61,
    s: fnv1a("button"),
    p: [{ k: 3, a: [0], n: 0 }],
  })}</ek-onceleaf></div>${script({ v: 7, c: 62, s: fnv1a("div,ek-onceleaf"), p: [{ k: 3, a: [0], n: 0 }] })}</ek-oncewrap>`;
/** A host with `@document:keydown`, which the tests make slow to load. */
export const slowKey = () => global("ek-slowkey", 63, "<p>s</p>", "p", [{ n: 4 }]);
/** A host whose `@document:click` handler dispatches a keydown at the document, and one with a click, a keyup and a keydown listener. */
export const nester = () => global("ek-nester", 64, "<p>n</p>", "p", [{ n: 0 }]);
export const qHost = () => global("ek-qhost", 65, "<p>q</p>", "p", [{ n: 0 }, { n: 5 }, { n: 4 }]);
/** A host with `@document:click.prevent.self`. */
export const preventSelf = () => global("ek-preventself", 66, "<p>x</p>", "p", [{ n: 0, e: 1 }]);
