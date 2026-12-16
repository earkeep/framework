/**
 * The head bootstrap of a resumable page (SSR-29 to SSR-31): one inline script, constant but for the URL of the runtime
 * entry it imports on the first wake.
 *
 * While the page is parsed, a MutationObserver on the document hands it every host script (`take`, `Y`) once its text parses:
 * it detaches the script, checks the signature, resolves each part's path to a node reference (`x`) and stores the host's
 * record in a `WeakMap` under `Symbol.for("earkeep.resume")`, or 0 when the host is stale. Capture listeners (not passive)
 * on the window and the document (an event of the window's own is heard there), and on the shadow root of each host it takes, for the ten events of `wire.ts` and the build's own (not passive
 * but for the build's own that no template binds with `.prevent`: `B`) call `wake` (`X`), when a host on the event's path has a
 * record that lists the type (`t`; the ten wake any host): the root's listener hears what stops at the root (`composed: false`); an event is handled once (`e.k`), by the window's listener when it
 * is the first (the window's capture comes before the document's). A host whose record lists a `@document:` or `@window:` listener (`d`) is kept in
 * `G` while it sleeps. Its capture listeners (`c`) are decided where the event is heard at capture: `wake` is given the host (`g`) and the listener's `.prevent` (`e`)
 * is applied at once. Its others are decided on the way up, by a bubble listener (`Z`) on the window (the event got through, whatever stopped it below: the
 * framework's own walk is at the document) and on the document (for an event dispatched at it, which does not bubble to the window): it records what the event
 * reached (`e.r`: 1 the document, 2 the window), applies the `.prevent` and gives `wake` the hosts, which joins the calls for one event. The event is stamped
 * with the time it was heard (`e.k`), which the runtime marks its dispatch again with, so that the listeners an awake element had then are not run again. `wake` is also given whether a
 * host on the path slept (`s`). A flag on a part's node says what the part's modifiers decide before any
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
  'let G=[];const S=\'[type="application/earkeep+json"]\',R=self[Symbol.for("earkeep.resume")]=new WeakMap,B="^".split(" "),O=(t,c)=>({capture:c,passive:!(E.indexOf(t)<10||B.includes(t))}),' +
  'E="click input change submit keydown keyup focusin focusout pointerdown pointerup%".split(" "),' +
  "T=n=>[...n.shadowRoot?.children||[],...n.children].flatMap(e=>[e.localName,.../-/.test(e.localName)?[]:T(e)])," +
  "Y=s=>{let j,r=0;try{j=JSON.parse(s.text)}catch{return}const h=s.parentNode,o=h.shadowRoot;s.remove();o?.querySelectorAll(S).forEach(Y);" +
  'try{j.s==T(h).join().split("").reduce((h,c)=>Math.imul(h^c.charCodeAt(),16777619),2166136261)>>>0&&' +
  '(j.p.map(p=>{p.x=p.a.reduce((n,s)=>s<0?n.shadowRoot:n.children[s],h)}),j.p.map(p=>p.e&&(p.x["~"+E[p.n]]|=p.e)),r=j)}catch{}R.set(h,r);r.d&&G.push(h);o&&E.map(t=>o.addEventListener(t,X,O(t,1)))},' +
  "H=(p,k,t,c)=>(G=G.filter(h=>h.isConnected&&R.get(h)?.d)).filter(h=>R.get(h).d.filter(q=>q.n==k&&p.includes(q.w?self:document)&&t(q)&&(c?.(q),1)).length)," +
  "L=(e,p,g,s)=>(X.i||=import(@)).then(m=>m.wake(e,p,g,s))," +
  "X=e=>{const p=e.composedPath(),c=e.currentTarget;if(e.k||c==self&&p.includes(document))return;e.k=performance.now();let f=0;const k=E.indexOf(e.type);" +
  'p.map(n=>{const g=n["~"+e.type]|0;let t=p[0],r;if(g&4)while((r=t.getRootNode())!=n.getRootNode()&&r.host)t=r.host;f|=g&4&&t!=n?0:g});' +
  "const g=H(p,k,q=>q.c,q=>f|=q.e);c instanceof ShadowRoot&&p.push(c.host);f&1&&e.preventDefault();const s=p.some(n=>R.has(n)&&(k<10||!R.get(n)||R.get(n).t?.includes(k)));" +
  "(s||g.length)&&(s&&f&2&&e.stopPropagation(),L(e,p,g,s))}," +
  "Z=e=>{if(e.v)return;const p=e.composedPath(),r=e.currentTarget==self?3:p[0]==document&&1,g=H(p,E.indexOf(e.type),q=>!q.c&&r&(q.w?2:1),q=>q.e&&e.preventDefault());e.r|=r;g.length&&L(e,p,g,0)}," +
  'M=new MutationObserver(()=>{document.querySelectorAll(S).forEach(Y);document.readyState<"l"&&M.disconnect()});' +
  "[document,self].map(d=>E.map(t=>{d.addEventListener(t,X,O(t,1));d.addEventListener(t,Z,O(t))}));M.observe(document,{childList:1,characterData:1,subtree:1})";

/** The bootstrap for a page whose runtime entry is `entry`: a URL, as the page's browser resolves it. `events` are the names the
 * build's templates bind beyond the ten (`BuildTables.events`): each is one more event it listens for, so the base is just under the 2 KB and a
 * build adds the length of its names and a space for each. */
export function bootstrap(entry: string, events: readonly string[] = [], blocking: readonly string[] = events): string {
  return SOURCE.replace("%", () => events.map((name) => ` ${name}`).join(""))
    .replace("^", () => blocking.join(" "))
    .replace("@", () => JSON.stringify(entry).replace(/</g, "\\u003c"));
}
