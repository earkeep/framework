/**
 * The head bootstrap of a resumable page (SSR-29 to SSR-31): one inline script, constant but for the URL of the runtime
 * entry it imports on the first wake.
 *
 * While the page is parsed, a MutationObserver on the document hands it every host script (`take`, `Y`) once its text parses:
 * it detaches the script, checks the signature, resolves each part's path to a node reference (`x`) and stores the host's
 * record in a `WeakMap` under `Symbol.for("earkeep.resume")`, or 0 when the host is stale. Capture listeners (not passive)
 * on the document, and on the shadow root of each host it takes, for the ten events of `wire.ts` and the build's own call
 * `wake` (`X`): the root's listener hears what stops at the root (`composed: false`), the document's what the window never
 * hears (`load`); an event is handled once (`e.k`). A flag on a part's node says what the part's modifiers decide before any
 * code loads (`e`, decided by the writer: 1 `.prevent`, 2 `.stop`, 4 `.self`, which limits the others to an event whose
 * target is the node): `X` prevents the default and, when the event's path holds a host with a record, stops the event
 * for `.stop` (the replay sends it through the handlers, which stop it where a client render would), imports the
 * runtime and hands it the event and its path (the shadow root's host added to a root's path).
 *
 * The source is hand-minified and at most 2 KB with a runtime URL of 35 characters and no events of the build's own
 * (SSR-30; the test counts it). `%` is where the build's own events go, as `" name"` each. That budget is why it differs
 * from the doc's listing:
 * - a part is resolved to its base node `x` only. What lies inside a range (a repeat's items, a conditional's branch) and
 *   a text part's gap are found by the runtime from `x`, at the wake, from the indexes the script holds. A `.prevent`
 *   inside a range is listed by the writer as a part of its own, with its path from the host, so it is flagged all the same.
 * - a script of a host inside a shadow root is not seen by the document's observer, so a host's `take` first takes the
 *   scripts in its own shadow root (their hosts come earlier in the document, inside it).
 * - the host's script is detached before its signature is computed, so no step skips it (it is the last child, and indexes
 *   before it do not move).
 * - the observer ends at the first batch of changes after the parser is done.
 *
 * A record is the script's JSON with `x` (a node) added to each part of `p`.
 */
const SOURCE =
  'const S=\'[type="application/earkeep+json"]\',R=self[Symbol.for("earkeep.resume")]=new WeakMap,O={capture:1,passive:0},' +
  'E="click input change submit keydown keyup focusin focusout pointerdown pointerup%".split(" "),' +
  "T=n=>[...n.shadowRoot?.children||[],...n.children].flatMap(e=>[e.localName,.../-/.test(e.localName)?[]:T(e)])," +
  "Y=s=>{let j,r=0;try{j=JSON.parse(s.text)}catch{return}const h=s.parentNode,o=h.shadowRoot;s.remove();o?.querySelectorAll(S).forEach(Y);" +
  'try{j.s==T(h).join().split("").reduce((h,c)=>Math.imul(h^c.charCodeAt(),16777619),2166136261)>>>0&&' +
  '(j.p.map(p=>{p.x=p.a.reduce((n,s)=>s<0?n.shadowRoot:n.children[s],h);p.e&&(p.x["~"+E[p.n]]|=p.e)}),r=j)}catch{}R.set(h,r);o&&E.map(t=>o.addEventListener(t,X,O))},' +
  'X=e=>{if(e.k)return;e.k=1;let f=0;const p=e.composedPath(),c=e.currentTarget;p.map((n,i)=>{const g=n["~"+e.type]|0;f|=g&4&&i&&p[i-1]!=n.shadowRoot?0:g});c.host&&p.push(c.host);f&1&&e.preventDefault();' +
  "p.some(R.has,R)&&(f&2&&e.stopPropagation(),(X.i||=import(@)).then(m=>m.wake(e,p)))}," +
  'M=new MutationObserver(()=>{document.querySelectorAll(S).forEach(Y);document.readyState<"l"&&M.disconnect()});' +
  "E.map(t=>document.addEventListener(t,X,O));M.observe(document,{childList:1,characterData:1,subtree:1})";

/** The bootstrap for a page whose runtime entry is `entry`: a URL, as the page's browser resolves it. `events` are the names the
 * build's templates bind beyond the ten (`BuildTables.events`): each is one more event it listens for, so the base is about 1.2 KB of the 2 KB and a
 * build adds the length of its names and a space for each. */
export function bootstrap(entry: string, events: readonly string[] = []): string {
  return SOURCE.replace("%", () => events.map((name) => ` ${name}`).join("")).replace("@", () =>
    JSON.stringify(entry).replace(/</g, "\\u003c"),
  );
}
