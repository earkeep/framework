/** The server DOM's tree: nodes, elements, documents, shadow roots and custom elements. */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  Comment,
  CustomElementRegistry,
  Document,
  DocumentFragment,
  Element,
  errors,
  HTMLElement,
  HTMLSlotElement,
  HTMLTemplateElement,
  Node,
  ShadowRoot,
  SVGElement,
  Text,
  connectTree,
  shadowOf,
} from "../../src/ssr/dom/nodes.ts";
import { parseDocument, serializeChildren } from "../../src/ssr/dom/html.ts";
import { RUN } from "../../src/server_protocol.ts";

/** A live document with its own registry, as a render has. */
function page(html = "") {
  const registry = new CustomElementRegistry();
  const doc = new Document(registry);
  parseDocument(html, doc);
  connectTree(doc);
  return { doc, registry, body: doc.body! };
}

const reported: unknown[] = [];
const report = errors.report;
afterEach(() => {
  errors.report = report;
  reported.length = 0;
});
function catchErrors() {
  errors.report = (e) => void reported.push(e);
}

describe("the tree", () => {
  it("links children, siblings and parents", () => {
    const { doc, body } = page();
    const a = doc.createElement("a");
    const b = doc.createTextNode("b");
    const c = doc.createComment("c");
    body.append(a, b);
    body.insertBefore(c, b);
    expect(body.childNodes).toEqual([a, c, b]);
    expect([body.firstChild, body.lastChild]).toEqual([a, b]);
    expect([c.previousSibling, c.nextSibling, c.parentNode, a.parentElement]).toEqual([a, b, body, body]);
    expect(doc.parentElement).toBeNull();
    expect(body.hasChildNodes()).toBe(true);
    expect(a.hasChildNodes()).toBe(false);
    body.removeChild(c);
    expect(body.childNodes).toEqual([a, b]);
    expect(c.parentNode).toBeNull();
    expect(body.replaceChild(c, a)).toBe(a);
    expect(body.childNodes).toEqual([c, b]);
    // Replacing a node by the one after it.
    body.replaceChild(b, c);
    expect(body.childNodes).toEqual([b]);
  });

  it("moves a fragment's children, and a node from its old place", () => {
    const { doc, body } = page();
    const fragment = doc.createDocumentFragment();
    fragment.append("x", doc.createElement("i"));
    body.appendChild(fragment);
    expect(fragment.childNodes).toEqual([]);
    expect(body.textContent).toBe("x");
    const i = body.lastChild!;
    body.insertBefore(i, body.firstChild);
    expect(body.firstChild).toBe(i);
    // Before itself: stays.
    body.insertBefore(i, i);
    expect(body.firstChild).toBe(i);
    const other = doc.createElement("div");
    body.append(other);
    other.appendChild(i);
    expect(i.parentNode).toBe(other);
  });

  it("refuses what a DOM refuses", () => {
    const { doc, body } = page();
    const text = doc.createTextNode("t");
    expect(() => text.appendChild(doc.createTextNode("u"))).toThrow(/cannot have children/);
    expect(() => body.appendChild(doc.documentElement!)).toThrow(/contains the parent/);
    expect(() => body.appendChild(new Document())).toThrow(/is a document/);
    expect(() => body.insertBefore(doc.createElement("p"), doc.createElement("q"))).toThrow(/not a child/);
    expect(() => doc.appendChild(doc.createTextNode("x"))).toThrow(/cannot hold text/);
    expect(() => body.removeChild(text)).toThrow(/not a child/);
    expect(() => body.replaceChild(text, doc.createElement("q"))).toThrow(/not a child/);
  });

  it("knows the root, what it contains, and where nodes are relative to each other", () => {
    const { doc, body } = page("<p><a></a><b></b></p><i></i>");
    const [p, i] = body.children;
    const [a, b] = p.children;
    expect(a.getRootNode()).toBe(doc);
    expect(a.isConnected).toBe(true);
    expect(body.contains(a)).toBe(true);
    expect(a.contains(body)).toBe(false);
    expect(a.contains(null)).toBe(false);
    expect(a.compareDocumentPosition(a)).toBe(0);
    expect(a.compareDocumentPosition(b)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(b.compareDocumentPosition(a)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    expect(p.compareDocumentPosition(a)).toBe(Node.DOCUMENT_POSITION_CONTAINED_BY | Node.DOCUMENT_POSITION_FOLLOWING);
    expect(a.compareDocumentPosition(p)).toBe(Node.DOCUMENT_POSITION_CONTAINS | Node.DOCUMENT_POSITION_PRECEDING);
    expect(i.compareDocumentPosition(a)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    p.append(doc.createElement("c"));
    expect(a.compareDocumentPosition(p.lastChild!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Apart: disconnected, in some order that holds both ways.
    const loose = doc.createElement("u");
    const there = a.compareDocumentPosition(loose);
    const back = loose.compareDocumentPosition(a);
    expect(there & 1 && back & 1).toBeTruthy();
    expect((there & 4) !== (back & 4)).toBe(true);
    expect(loose.compareDocumentPosition(doc.createElement("v")) & 1).toBe(1);
  });

  it("reads and sets text", () => {
    const { doc, body } = page("<p>a<!--c--><b>b</b></p>");
    const p = body.firstElementChild!;
    expect(p.textContent).toBe("ab");
    p.textContent = "new";
    expect(p.childNodes.map((n) => n.nodeName)).toEqual(["#text"]);
    p.textContent = "";
    expect(p.childNodes).toEqual([]);
    p.textContent = null;
    expect(p.textContent).toBe("");
    expect(doc.textContent).toBeNull();
    doc.textContent = "ignored";
    expect(doc.documentElement).not.toBeNull();
    const text = doc.createTextNode("t");
    text.data = "data";
    expect([text.nodeValue, text.textContent, text.length, text.nodeType, text.nodeName]).toEqual(["data", "data", 4, 3, "#text"]);
    text.nodeValue = "value";
    text.textContent = "content";
    expect(text.data).toBe("content");
    text.textContent = null as never;
    expect(text.data).toBe("");
    const comment = doc.createComment("c");
    expect([comment.nodeType, comment.nodeName]).toEqual([8, "#comment"]);
    expect([doc.nodeType, doc.nodeName, doc.nodeValue]).toEqual([9, "#document", null]);
    expect([doc.createDocumentFragment().nodeType, doc.createDocumentFragment().nodeName]).toEqual([11, "#document-fragment"]);
    expect(Node.prototype.nodeType).toBe(0);
    expect(Object.getOwnPropertyDescriptor(Node.prototype, "nodeName")!.get!.call(text)).toBe("");
    expect(Node.ELEMENT_NODE).toBe(1);
    expect((text as unknown as { ELEMENT_NODE: number }).ELEMENT_NODE).toBe(1);
  });

  it("places nodes before, after and in place of a node", () => {
    const { doc, body } = page("<a></a><b></b><c></c>");
    const [a, b, c] = body.children;
    const names = () => body.childNodes.map((n) => (n instanceof Element ? n.localName : (n as Text).data)).join(",");
    b.before("x", c);
    expect(names()).toBe("a,x,c,b");
    b.after(a, "y");
    expect(names()).toBe("x,c,b,a,y");
    c.replaceWith("z", c);
    expect(names()).toBe("x,z,c,b,a,y");
    b.replaceWith("w");
    expect(names()).toBe("x,z,c,w,a,y");
    // Itself among what it is replaced with, first: it moves into the fragment, so the rest go where it was.
    a.replaceWith(a, "v");
    expect(names()).toBe("x,z,c,w,a,v,y");
    // The first node, with the nodes before it among those it is placed before.
    const x = body.firstChild!;
    c.before(x);
    expect(names()).toBe("z,x,c,w,a,v,y");
    // Its own neighbours among what goes next to it: they stay next to it.
    const [w, aa] = [body.childNodes[3], body.childNodes[4]] as Element[];
    w.after(aa, "u");
    aa.before(w);
    expect(names()).toBe("z,x,c,w,a,u,v,y");
    (body.childNodes[5] as Text).remove();
    (body.firstChild as Text).before("first");
    expect(names()).toBe("first,z,x,c,w,a,v,y");
    const text = body.firstChild as Text;
    text.after("after");
    text.before("before");
    text.replaceWith("replaced");
    expect(names()).toBe("before,replaced,after,z,x,c,w,a,v,y");
    (body.lastChild as Text).remove();
    a.remove();
    expect(names()).toBe("before,replaced,after,z,x,c,w,v");
    // Without a parent: nothing happens.
    const loose = doc.createElement("p");
    const words = doc.createTextNode("loose");
    loose.before("x");
    loose.after("x");
    loose.replaceWith("x");
    loose.remove();
    words.remove();
    words.before("x");
    expect(loose.parentNode).toBeNull();
  });

  it("holds children as a parent: elements, append, prepend, replace", () => {
    const { doc, body } = page("x<a></a>y<b></b>z");
    expect(body.children.map((e) => e.localName)).toEqual(["a", "b"]);
    expect([body.firstElementChild!.localName, body.lastElementChild!.localName, body.childElementCount]).toEqual(["a", "b", 2]);
    expect([body.children[0].nextElementSibling!.localName, body.children[1].previousElementSibling!.localName]).toEqual(["b", "a"]);
    expect([body.children[1].nextElementSibling, body.children[0].previousElementSibling]).toEqual([null, null]);
    const empty = doc.createElement("p");
    expect([empty.firstElementChild, empty.lastElementChild]).toEqual([null, null]);
    empty.append("t");
    expect([empty.firstElementChild, empty.lastElementChild]).toEqual([null, null]);
    body.prepend("start", doc.createElement("s"));
    expect(body.childNodes.slice(0, 2).map((n) => n.nodeName)).toEqual(["#text", "S"]);
    body.replaceChildren(doc.createElement("only"), "text");
    expect(body.childNodes.map((n) => n.nodeName)).toEqual(["ONLY", "#text"]);
  });

  it("finds elements by selector and id", () => {
    const { doc, body } = page('<p id="one" class="a"><span class="a">s</span></p><i id="two"></i>');
    expect(body.querySelector(".a")!.localName).toBe("p");
    expect(body.querySelectorAll(".a").map((e) => e.localName)).toEqual(["p", "span"]);
    expect(body.querySelector("nope")).toBeNull();
    expect(doc.getElementById("two")!.localName).toBe("i");
    expect(doc.getElementById("three")).toBeNull();
    // Not itself.
    const p = doc.getElementById("one")!;
    expect(p.querySelector("p")).toBeNull();
    expect(body.children[1].closest("body")).toBe(body);
    expect(body.children[1].closest("p")).toBeNull();
  });

  it("clones, deep or not, templates with their content", () => {
    const { doc, body } = page('<p a="1">t<!--c--><template><b>in</b></template></p>');
    const p = body.firstElementChild!;
    const shallow = p.cloneNode() as Element;
    expect([shallow.getAttribute("a"), shallow.childNodes.length]).toEqual(["1", 0]);
    const deep = p.cloneNode(true) as Element;
    expect(deep.outerHTML).toBe(p.outerHTML);
    expect((deep.lastChild as HTMLTemplateElement).content.firstChild).not.toBe((p.lastChild as HTMLTemplateElement).content.firstChild);
    const fragment = doc.createDocumentFragment();
    fragment.append("f");
    expect((fragment.cloneNode(true) as DocumentFragment).textContent).toBe("f");
    const copy = doc.cloneNode(true) as Document;
    expect(copy).toBeInstanceOf(Document);
    expect(copy.documentElement!.localName).toBe("html");
  });

  it("adopts nodes into another document", () => {
    const { doc } = page();
    const other = page().doc;
    const p = other.createElement("p");
    p.append(other.createTextNode("t"));
    other.body!.append(p);
    expect(doc.adoptNode(p)).toBe(p);
    expect([p.ownerDocument, p.firstChild!.ownerDocument, p.parentNode]).toEqual([doc, doc, null]);
    const loose = other.createElement("q");
    doc.adoptNode(loose);
    expect(loose.ownerDocument).toBe(doc);
    // Inserted into another document's tree: adopted too.
    const moved = other.createElement("r");
    doc.body!.append(moved);
    expect(moved.ownerDocument).toBe(doc);
    const imported = doc.importNode(other.createElement("s"));
    expect(imported.ownerDocument).toBe(doc);
  });

  it("deletes a range between two children", () => {
    const { doc, body } = page("<a></a>1<b></b>2<c></c>");
    const [a, , c] = body.children;
    const range = doc.createRange();
    range.setStartAfter(a);
    range.setEndBefore(c);
    range.deleteContents();
    expect(body.childNodes).toEqual([a, c]);
    const other = doc.createRange();
    other.setStart(body, 0);
    other.setEnd(a, 0);
    expect(() => other.deleteContents()).toThrow(/within one parent/);
  });
});

describe("elements", () => {
  it("keep attributes, case-insensitive in HTML", () => {
    const { doc } = page();
    const el = doc.createElement("DIV");
    expect([el.localName, el.tagName, el.nodeName, el.namespaceURI]).toEqual(["div", "DIV", "DIV", "http://www.w3.org/1999/xhtml"]);
    el.setAttribute("Data-X", "1");
    expect([el.getAttribute("data-x"), el.getAttribute("DATA-X"), el.hasAttribute("data-x"), el.hasAttributes()]).toEqual([
      "1",
      "1",
      true,
      true,
    ]);
    el.setAttribute("data-x", "2");
    expect(el.getAttributeNames()).toEqual(["data-x"]);
    expect(el.attributes[0].localName).toBe("data-x");
    el.removeAttribute("DATA-X");
    el.removeAttribute("missing");
    expect(el.hasAttributes()).toBe(false);
    expect(el.toggleAttribute("t")).toBe(true);
    expect(el.toggleAttribute("t", true)).toBe(true);
    expect(el.toggleAttribute("t")).toBe(false);
    expect(el.toggleAttribute("t", false)).toBe(false);
    expect(() => el.setAttribute("a b", "")).toThrow(/not a valid attribute name/);
    expect(() => doc.createElement("1x")).toThrow(/not a valid element name/);
    expect(() => doc.createElementNS(null, "<x")).toThrow(/not a valid element name/);
  });

  it("reflect id, class, slot, hidden, title and lang", () => {
    const { doc } = page();
    const el = doc.createElement("p") as HTMLElement;
    expect([el.id, el.className, el.slot, el.hidden, el.title, el.lang]).toEqual(["", "", "", false, "", ""]);
    el.id = "i";
    el.className = "c";
    el.slot = "s";
    el.hidden = true;
    el.title = "t";
    el.lang = "cs";
    expect(el.outerHTML).toBe('<p id="i" class="c" slot="s" hidden title="t" lang="cs"></p>');
    el.hidden = false;
    expect(el.hasAttribute("hidden")).toBe(false);
  });

  it("have a class list", () => {
    const { doc } = page();
    const el = doc.createElement("p");
    el.classList.remove("x");
    expect(el.hasAttribute("class")).toBe(false);
    el.classList.add("a", "b", "a");
    expect([el.className, el.classList.length, el.classList.value, el.classList.contains("b")]).toEqual(["a b", 2, "a b", true]);
    el.classList.remove("a");
    expect(el.classList.toggle("c")).toBe(true);
    expect(el.classList.toggle("c")).toBe(false);
    expect(el.classList.toggle("d", true)).toBe(true);
    expect([...el.classList]).toEqual(["b", "d"]);
  });

  it("have a dataset", () => {
    const { doc } = page();
    const el = doc.createElement("p");
    const data = el.dataset;
    data.userId = "7";
    expect(el.getAttribute("data-user-id")).toBe("7");
    expect([data.userId, data.missing, "userId" in data, "missing" in data]).toEqual(["7", undefined, true, false]);
    el.setAttribute("other", "x");
    expect(Object.keys(data)).toEqual(["userId"]);
    expect({ ...data }).toEqual({ userId: "7" });
    expect(Object.getOwnPropertyDescriptor(data, "missing")).toBeUndefined();
    expect((data as Record<symbol, unknown>)[Symbol.iterator]).toBeUndefined();
    delete data.userId;
    expect(el.hasAttribute("data-user-id")).toBe(false);
    expect(el.dataset).toBe(data);
  });

  it("have an inline style", () => {
    const { doc } = page();
    const el = doc.createElement("p");
    el.style.setProperty("color", "red");
    expect(el.getAttribute("style")).toBe("color: red;");
    expect(el.style).toBe(el.style);
  });

  it("have no layout, and take focus as a no-op", () => {
    const { doc } = page();
    const el = doc.createElement("p");
    el.focus();
    el.blur();
    const box = el.getBoundingClientRect();
    expect([box.width, box.height, box.toJSON()]).toEqual([0, 0, {}]);
  });

  it("read and set their markup", () => {
    const { doc } = page();
    const el = doc.createElement("p");
    el.innerHTML = "<b>x</b>&amp;";
    expect(el.innerHTML).toBe("<b>x</b>&amp;");
    expect(el.outerHTML).toBe("<p><b>x</b>&amp;</p>");
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    expect(svg).toBeInstanceOf(SVGElement);
    expect([svg.tagName, svg.namespaceURI]).toEqual(["svg", "http://www.w3.org/2000/svg"]);
    svg.setAttribute("viewBox", "0 0 1 1");
    expect(svg.getAttribute("viewBox")).toBe("0 0 1 1");
    svg.removeAttribute("viewBox");
    expect(svg.getAttribute("viewBox")).toBeNull();
    const math = doc.createElementNS("http://www.w3.org/1998/Math/MathML", "math");
    expect(math.constructor).toBe(Element);
  });

  it("are templates and slots by tag", () => {
    const { doc } = page();
    const template = doc.createElement("template") as HTMLTemplateElement;
    expect(template).toBeInstanceOf(HTMLTemplateElement);
    template.innerHTML = "<x-inert></x-inert>";
    expect(template.innerHTML).toBe("<x-inert></x-inert>");
    // Inert: the content is in the template document, where nothing upgrades.
    expect(template.content.ownerDocument).toBe(doc.templateDocument);
    expect(doc.templateDocument.templateDocument).toBe(doc.templateDocument);
    expect(template.childNodes).toEqual([]);
    const slot = doc.createElement("slot") as HTMLSlotElement;
    expect(slot).toBeInstanceOf(HTMLSlotElement);
    expect(slot.name).toBe("");
    slot.name = "n";
    expect([slot.name, slot.assignedNodes(), slot.assignedElements()]).toEqual(["n", [], []]);
  });
});

describe("shadow roots", () => {
  it("hold a tree of their own, open or closed", () => {
    const { doc, body } = page();
    const host = doc.createElement("x-host");
    body.append(host);
    const root = host.attachShadow({ mode: "open", delegatesFocus: true });
    expect(root).toBeInstanceOf(ShadowRoot);
    expect([host.shadowRoot, root.host, root.mode, root.delegatesFocus, root.activeElement, shadowOf(host)]).toEqual([
      root,
      host,
      "open",
      true,
      null,
      root,
    ]);
    expect(() => host.attachShadow({ mode: "open" })).toThrow(/already has a shadow root/);
    root.innerHTML = "<b>in</b>";
    expect(root.innerHTML).toBe("<b>in</b>");
    const inner = root.firstChild!;
    expect([inner.getRootNode(), inner.getRootNode({ composed: true }), inner.isConnected]).toEqual([root, doc, true]);
    const closed = doc.createElement("x-closed");
    const hidden = closed.attachShadow({ mode: "closed" });
    expect([closed.shadowRoot, shadowOf(closed), hidden.delegatesFocus]).toEqual([null, hidden, false]);
    expect(() => hidden.appendChild(closed)).toThrow(/contains the parent/);
  });

  it("give internals with their shadow root, once", () => {
    const { doc } = page();
    const el = doc.createElement("x-form");
    const root = el.attachShadow({ mode: "closed" });
    const internals = el.attachInternals();
    expect(internals.shadowRoot).toBe(root);
    internals.setFormValue();
    internals.setValidity();
    expect([internals.checkValidity(), internals.reportValidity(), internals.form, internals.labels, internals.states.size]).toEqual([
      true,
      true,
      null,
      [],
      0,
    ]);
    expect(() => el.attachInternals()).toThrow(/already called/);
  });
});

describe("documents", () => {
  it("know their parts", () => {
    const { doc } = page("<title> T </title><p></p>");
    expect([doc.documentElement!.localName, doc.head!.localName, doc.body!.localName, doc.title]).toEqual(["html", "head", "body", "T"]);
    expect(doc.activeElement).toBe(doc.body);
    expect(doc.readyState).toBe("complete");
    expect(doc.location).toBeNull();
    doc.defaultView = Object.assign(new (class extends Node {})(null), { location: "here" }) as never;
    expect(doc.location).toBe("here");
    const empty = new Document();
    expect([empty.documentElement, empty.head, empty.body, empty.title]).toEqual([null, null, null, ""]);
    parseDocument("", empty);
    empty.documentElement!.replaceChildren();
    expect([empty.head, empty.body]).toEqual([null, null]);
    expect(empty.templateDocument).toBe(empty);
  });

  it("run code in their request as it comes, by default", () => {
    const ran: number[] = [];
    new Document()[RUN](() => ran.push(1));
    expect(ran).toEqual([1]);
  });
});

describe("custom elements", () => {
  class Logged extends HTMLElement {
    static observedAttributes = ["label"];
    log: string[] = [];
    connectedCallback() {
      this.log.push(`connected ${this.isConnected}`);
    }
    disconnectedCallback() {
      this.log.push("disconnected");
    }
    attributeChangedCallback(name: string, old: string | null, value: string | null) {
      this.log.push(`${name} ${old} → ${value}`);
    }
  }

  it("construct as created, and connect, disconnect and hear observed attributes", () => {
    const { doc, registry, body } = page();
    registry.define("x-logged", Logged);
    const el = doc.createElement("x-logged") as Logged;
    expect(el).toBeInstanceOf(Logged);
    expect(el.customState).toBe("custom");
    el.setAttribute("label", "a");
    el.setAttribute("other", "b");
    body.append(el);
    el.setAttribute("label", "c");
    el.removeAttribute("label");
    el.remove();
    expect(el.log).toEqual(["label null → a", "connected true", "label a → c", "label c → null", "disconnected"]);
  });

  it("upgrade when defined, then hear their attributes and connect", () => {
    const { doc, registry, body } = page('<x-later label="first"></x-later>');
    const el = body.firstElementChild!;
    expect(el.customState).toBe("undefined");
    const runs: string[] = [];
    doc[RUN] = (fn) => {
      runs.push("in the page");
      fn();
    };
    registry.documents.add(doc);
    class Later extends Logged {}
    registry.define("x-later", Later);
    expect(el).toBeInstanceOf(Later);
    expect((el as Logged).log).toEqual(["label null → first", "connected true"]);
    expect(runs).toEqual(["in the page"]);
    expect(registry.getName(Later)).toBe("x-later");
    expect(registry.getName(class extends HTMLElement {})).toBeNull();
  });

  it("upgrade as they connect, as a parser and cloning leave them", () => {
    const { doc, registry, body } = page();
    class Parsed extends Logged {}
    registry.define("x-parsed", Parsed);
    const holder = doc.createElement("div");
    holder.innerHTML = "<x-parsed></x-parsed>";
    expect(holder.firstElementChild!.customState).toBe("undefined");
    body.append(holder);
    expect((holder.firstElementChild as Logged).log).toEqual(["connected true"]);
    // Cloned: upgraded before the clone returns, not connected yet.
    const clone = holder.cloneNode(true) as Element;
    expect((clone.firstElementChild as Logged).log).toEqual([]);
    expect(clone.firstElementChild!.customState).toBe("custom");
    // An element of a name nothing defines stays as it is, cloned too.
    body.innerHTML = "<x-nobody></x-nobody>";
    expect(body.firstElementChild!.customState).toBe("undefined");
    expect((body.firstElementChild!.cloneNode() as Element).customState).toBe("undefined");
    expect(registry.get("x-nobody")).toBeUndefined();
  });

  it("are left alone while the document is not live, and in template documents", () => {
    const registry = new CustomElementRegistry();
    registry.define("x-quiet", class extends Logged {});
    const doc = new Document(registry);
    parseDocument("<x-quiet></x-quiet>", doc);
    expect(doc.body!.firstElementChild!.customState).toBe("undefined");
    // Not live: created as the parser does.
    expect(doc.createElement("x-quiet").customState).toBe("undefined");
    connectTree(doc);
    expect(doc.body!.firstElementChild!.customState).toBe("custom");
    const template = doc.templateDocument.createElement("x-quiet");
    expect(template.customState).toBe("undefined");
    doc.templateDocument.createElement("div").appendChild(template);
    expect(template.customState).toBe("undefined");
  });

  it("are upgraded on request, and waited for", async () => {
    const { doc, registry } = page();
    const el = doc.createElement("x-asked");
    const defined = registry.whenDefined("x-asked");
    expect(registry.whenDefined("x-asked")).toBe(defined);
    class Asked extends Logged {}
    registry.define("x-asked", Asked);
    expect(await defined).toBe(Asked);
    expect(await registry.whenDefined("x-asked")).toBe(Asked);
    registry.upgrade(el);
    expect(el).toBeInstanceOf(Asked);
    // Upgrading again does nothing.
    registry.upgrade(el);
    expect(registry.get("x-asked")).toBe(Asked);
    expect(registry.definitionOf(el)!.name).toBe("x-asked");
    expect(registry.nameOf(Asked)).toBe("x-asked");
  });

  it("refuse bad names and second definitions", () => {
    const { registry } = page();
    class A extends HTMLElement {}
    expect(() => registry.define("nodash", A)).toThrow(/not a valid custom element name/);
    expect(() => registry.define("font-face", A)).toThrow(/not a valid custom element name/);
    registry.define("x-a", A);
    expect(() => registry.define("x-a", class extends HTMLElement {})).toThrow(/already been defined/);
    expect(() => registry.define("x-b", A)).toThrow(/another name/);
  });

  it("connect and upgrade inside shadow trees, and need no callbacks", () => {
    const { doc, registry, body } = page();
    registry.define("x-plain", class extends HTMLElement {});
    const host = doc.createElement("x-host");
    host.attachShadow({ mode: "open" }).innerHTML = "<x-plain hidden></x-plain>";
    class Observing extends Logged {}
    registry.define("x-observing", Observing);
    host.shadowRoot!.append(doc.createElement("x-observing"));
    body.append(host);
    expect(host.shadowRoot!.firstElementChild!.customState).toBe("custom");
    expect((host.shadowRoot!.lastElementChild as Logged).log).toEqual(["connected true"]);
    host.remove();
    // Upgraded on request through text too, an attribute it does not observe left alone.
    const fragment = doc.createDocumentFragment();
    fragment.append("text", doc.createElement("x-unasked"));
    (fragment.lastChild as Element).setAttribute("other", "x");
    registry.define("x-unasked", class extends Logged {});
    registry.upgrade(fragment);
    expect((fragment.lastChild as Logged).log).toEqual([]);
  });

  it("report what their constructors and callbacks throw, and fail", () => {
    catchErrors();
    const { doc, registry, body } = page("<x-throws-later></x-throws-later><x-returns-other></x-returns-other>");
    class Throws extends HTMLElement {
      constructor() {
        super();
        throw new Error("constructor");
      }
    }
    registry.define("x-throws", Throws);
    const made = doc.createElement("x-throws");
    expect([made.customState, made.constructor]).toEqual(["failed", HTMLElement]);
    registry.documents.add(doc);
    registry.define("x-throws-later", class extends Throws {});
    expect(body.firstElementChild!.customState).toBe("failed");
    registry.define(
      "x-returns-other",
      class extends HTMLElement {
        constructor() {
          super();
          return doc.createElement("p") as unknown as this;
        }
      },
    );
    expect(body.lastElementChild!.customState).toBe("failed");
    class Noisy extends HTMLElement {
      static observedAttributes = ["a"];
      connectedCallback() {
        throw new Error("connected");
      }
      attributeChangedCallback() {
        throw new Error("attribute");
      }
    }
    registry.define("x-noisy", Noisy);
    body.innerHTML = '<x-noisy a="1"></x-noisy>';
    body.firstElementChild!.setAttribute("a", "2");
    expect(reported.map((e) => (e as Error).message)).toEqual([
      "constructor",
      "constructor",
      expect.stringMatching(/did not return the element/),
      "attribute",
      "connected",
      "attribute",
    ]);
  });

  it("are reported to the console unless something listens", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    report(new Error("logged"), null);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("are plain comments and text otherwise", () => {
    const { doc } = page();
    expect(doc.createComment("x")).toBeInstanceOf(Comment);
    expect(doc.createTextNode("x")).toBeInstanceOf(Text);
  });
});

describe("before a window takes over", () => {
  it("reports errors to the console, and has no document to make elements in", async () => {
    vi.resetModules();
    const fresh = await import("../../src/ssr/dom/nodes.ts");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fresh.errors.report(new Error("logged"), null);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    expect(() => new (class extends fresh.HTMLElement {})()).toThrow(/No document to create an element in/);
  });
});

describe("form controls on the server", () => {
  const controls = () => {
    const { body } = page(
      "<input id=i><textarea id=t></textarea><select id=s><option value=a>A</option><option>b</option></select><details id=d></details>",
    );
    return { body, get: (id: string) => body.querySelector(`#${id}`) as never as Record<string, unknown> & Element };
  };

  it("write a number or a date as the text of the control's type, and read them back", () => {
    const { get } = controls();
    const input = get("i");
    expect(input.valueAsNumber).toBeNaN();
    expect(input.valueAsDate).toBeNull();
    input.valueAsNumber = 2.5;
    expect(input.value).toBe("2.5");
    expect(input.valueAsNumber).toBe(2.5);
    input.valueAsNumber = NaN;
    expect(input.hasAttribute("value")).toBe(false);
    const day = new Date(Date.UTC(2026, 11, 15, 7, 30));
    input.valueAsDate = day;
    expect(input.value).toBe("2026-12-15");
    expect(input.valueAsDate).toEqual(new Date("2026-12-15"));
    input.setAttribute("type", "time");
    input.valueAsDate = day;
    expect(input.value).toBe("07:30");
    input.setAttribute("type", "month");
    input.valueAsDate = day;
    expect(input.value).toBe("2026-12");
    input.setAttribute("type", "time");
    input.valueAsDate = new Date(Date.UTC(2026, 11, 15, 7, 30, 15));
    expect(input.value).toBe("07:30:15");
    input.valueAsDate = new Date(Date.UTC(2026, 11, 15, 7, 30, 15, 250));
    expect(input.value).toBe("07:30:15.250");
    input.setAttribute("type", "week");
    for (const [at, week] of [
      [Date.UTC(2026, 11, 15), "2026-W51"],
      [Date.UTC(2021, 0, 1), "2020-W53"],
      [Date.UTC(2024, 11, 30), "2025-W01"],
      [Date.UTC(2026, 0, 4), "2026-W01"],
    ] as const) {
      input.valueAsDate = new Date(at);
      expect(input.value).toBe(week);
    }
    input.valueAsDate = new Date(NaN);
    expect(input.hasAttribute("value")).toBe(false);
    input.valueAsDate = day;
    input.valueAsDate = null;
    expect(input.hasAttribute("value")).toBe(false);
  });

  it("draw value, checked and open as the attributes the browser starts from", () => {
    const { get } = controls();
    const input = get("i");
    input.value = "x";
    input.checked = true;
    expect(input.getAttribute("value")).toBe("x");
    expect(input.value).toBe("x");
    expect(input.hasAttribute("checked")).toBe(true);
    expect(input.checked).toBe(true);
    input.value = null;
    input.checked = false;
    expect(input.hasAttribute("value")).toBe(false);
    expect(input.value).toBe("");
    const area = get("t");
    area.value = "notes";
    expect(area.textContent).toBe("notes");
    expect(area.value).toBe("notes");
    const details = get("d");
    details.open = true;
    expect(details.open).toBe(true);
    expect(details.getAttribute("open")).toBe("");
  });

  it("mark the options a select's value or values name when the page is written", () => {
    const { get, body } = controls();
    const select = get("s");
    expect(select.value).toBe("");
    expect(select.selectedValues).toEqual([]);
    expect(serializeChildren(body)).toContain('<option value="a">A</option><option>b</option>');
    select.value = "b";
    expect(select.value).toBe("b");
    expect(serializeChildren(body)).toContain('<option value="a">A</option><option selected>b</option>');
    select.selectedValues = ["a", "b"];
    expect(select.selectedValues).toEqual(["a", "b"]);
    expect(serializeChildren(body)).toContain('<option value="a" selected>A</option><option selected>b</option>');
    const [a, b] = [...(select as unknown as Element).querySelectorAll("option")] as never as Record<string, unknown>[];
    expect([a.selected, a.value, b.value]).toEqual([true, "a", "b"]);
    a.selected = false;
    expect(a.selected).toBe(false);
  });
});
